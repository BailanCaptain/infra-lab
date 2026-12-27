import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Link, useLocation } from "react-router";
import { isPlainPrimaryLinkClick } from "../content/wiki/links";
import { getBootstrapReaderMeta, subscribeBootstrapReaderMeta } from "../content/wiki/reader-bootstrap";
import { prewarmSiteNavTarget } from "./routePreload";
import { workbenchSessionKey } from "./tools/workbench/sessionKey";
import { FIRST_PAGE_ID, useLastReadPageId } from "./wiki/readingProgressStore";

const NAV_PREWARM_DEBOUNCE_MS = 65;

const ENTRANCES = [
  {
    to: "/home",
    label: "首页",
    display: "首页",
    detail: "回到大模型推理之旅首页",
    kind: "home",
  },
  {
    to: "/wiki",
    label: "主章节",
    display: "知识库",
    detail: "按主题浏览完整知识库",
    kind: "wiki",
  },
  {
    to: "/journey",
    label: "硅基算力工坊巡礼",
    display: "工坊",
    detail: "2.5D 硅基算力工坊漫步 · 贯通全书 8 幕 40 篇顺读主线",
    kind: "3d",
  },
  {
    to: "/model",
    label: "模型",
    display: "模型",
    detail: "模型探索 · 观察 Qwen3 与 GLM 的计算过程",
    kind: "3d",
  },
  {
    to: "/hardware",
    label: "硬件",
    display: "硬件",
    detail: "硬件探索 · 从机柜走进芯片",
    kind: "3d",
  },
  {
    to: "/tools",
    label: "推理工作台",
    display: "工作台",
    detail: "选模型、设计昇腾部署、分析性能与检查配置",
    kind: "workbench",
  },
] as const;

export function resolveSiteNavCurrent(pathname: string): string {
  if (pathname === "/chapters" || pathname.startsWith("/chapters/") || pathname.startsWith("/wiki")) {
    return "/wiki";
  }
  if (pathname.startsWith("/journey")) return "/journey";
  if (pathname.startsWith("/tools")) return "/tools";
  if (pathname === "/" || pathname === "/home" || pathname === "/archive/home") return "/home";
  return pathname;
}

function isCatalogReturnToStudio(pathname: string, search: string) {
  return pathname === "/model" && new URLSearchParams(search).get("catalog") === "1";
}

export function SiteNav() {
  const location = useLocation();
  const { pathname, search } = location;
  const preserveStudioSession = isCatalogReturnToStudio(pathname, search);
  const current = resolveSiteNavCurrent(pathname);
  const { canonicalByRouteId } = useSyncExternalStore(
    subscribeBootstrapReaderMeta,
    getBootstrapReaderMeta,
    getBootstrapReaderMeta,
  );
  const rawLastReadId = useLastReadPageId();
  const resolvedLastReadId = useMemo(() => {
    const clean = rawLastReadId?.trim();
    if (!clean) return undefined;
    return canonicalByRouteId[clean];
  }, [rawLastReadId, canonicalByRouteId]);
  const wikiTargetTo = `/wiki/${resolvedLastReadId ?? FIRST_PAGE_ID}`;
  const isHome = current === "/home";
  const prewarmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelScheduledPrewarm = useCallback(() => {
    if (prewarmTimerRef.current !== null) {
      clearTimeout(prewarmTimerRef.current);
      prewarmTimerRef.current = null;
    }
  }, []);

  const schedulePrewarm = useCallback(
    (targetTo: string, isActive: boolean, immediate = false) => {
      cancelScheduledPrewarm();
      if (isActive || targetTo.startsWith("/journey")) return;
      if (immediate) {
        prewarmSiteNavTarget(targetTo);
        return;
      }
      prewarmTimerRef.current = setTimeout(() => {
        prewarmTimerRef.current = null;
        prewarmSiteNavTarget(targetTo);
      }, NAV_PREWARM_DEBOUNCE_MS);
    },
    [cancelScheduledPrewarm],
  );

  useEffect(() => cancelScheduledPrewarm, [cancelScheduledPrewarm]);

  return (
    <nav className="site-nav site-optical-nav" aria-label="全站导航">
      {ENTRANCES.map((item) => {
        const { to, label, display, detail, kind } = item;
        const active = current === to;
        const targetTo = kind === "wiki" ? wikiTargetTo : to;
        const cls = [
          "site-optical-tab",
          active ? "active" : "",
          kind === "home" ? "is-nav-home" : "",
          kind === "3d" ? "is-nav-3d" : "",
          kind === "workbench" ? "is-nav-workbench" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <Link
            key={to}
            to={targetTo}
            state={
              preserveStudioSession && to === "/tools"
                ? { studioSession: workbenchSessionKey(location) }
                : undefined
            }
            aria-label={label}
            title={detail}
            className={cls}
            aria-current={active ? "page" : undefined}
            onPointerEnter={() => schedulePrewarm(targetTo, active, false)}
            onPointerLeave={cancelScheduledPrewarm}
            onFocus={() => schedulePrewarm(targetTo, active, true)}
            onClick={
              kind === "home" && isHome
                ? (event) => {
                    if (!isPlainPrimaryLinkClick(event)) return;
                    if (pathname === "/home" && !search) {
                      event.preventDefault();
                    }
                    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
                    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
                  }
                : undefined
            }
          >
            <strong>{display}</strong>
          </Link>
        );
      })}
    </nav>
  );
}
