import { useEffect, useState, useSyncExternalStore } from "react";
import { DEFAULT_THEME, getTheme, subscribeTheme, type ThemeMode } from "../../../../../design/theme";
import {
  resolveScoreLayoutSpecV25,
  type ScoreLayoutSpecV25,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";

export interface WorkbenchViewportMetrics {
  readonly width: number;
  readonly height: number;
  readonly siteNavRawHeight: number;
  readonly layoutSpec: ScoreLayoutSpecV25;
  readonly theme: ThemeMode;
  readonly reducedMotion: boolean;
}

function measureSiteNavHeight(): number {
  if (typeof document === "undefined") return 44;
  const header =
    document.querySelector<HTMLElement>(".reader-header.is-optical") ??
    document.querySelector<HTMLElement>("header.reader-header") ??
    document.querySelector<HTMLElement>("nav.site-nav");
  if (!header) return 44;
  const h = header.getBoundingClientRect().height;
  return Number.isFinite(h) && h > 0 ? Math.round(h) : 44;
}

/**
 * Measure live viewport dimensions and outer SiteNav border-box height via ResizeObserver (§2.1).
 * Pure & SSR-safe: defaults to 1280×800 / SiteNav=44px / Porcelain when `window` is unavailable.
 */
export function useWorkbenchV25Viewport(): WorkbenchViewportMetrics {
  const theme = useSyncExternalStore(
    subscribeTheme,
    () => (typeof document === "undefined" ? DEFAULT_THEME : getTheme()),
    () => DEFAULT_THEME,
  );

  const [size, setSize] = useState<{
    readonly width: number;
    readonly height: number;
    readonly siteNavRawHeight: number;
  }>(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
    siteNavRawHeight: measureSiteNavHeight(),
  }));

  const [reducedMotion, setReducedMotion] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const update = () => {
      const nextW = window.innerWidth;
      const nextH = window.innerHeight;
      const nextNav = measureSiteNavHeight();
      setSize((prev) =>
        prev.width === nextW && prev.height === nextH && prev.siteNavRawHeight === nextNav
          ? prev
          : { width: nextW, height: nextH, siteNavRawHeight: nextNav },
      );
    };

    update();
    window.addEventListener("resize", update);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      const header =
        document.querySelector<HTMLElement>(".reader-header.is-optical") ??
        document.querySelector<HTMLElement>("header.reader-header") ??
        document.querySelector<HTMLElement>("nav.site-nav");
      if (header) {
        ro = new ResizeObserver(update);
        ro.observe(header);
      }
    }

    const mq =
      typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    if (mq) {
      setReducedMotion(mq.matches);
      const onMq = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
      mq.addEventListener("change", onMq);
      return () => {
        window.removeEventListener("resize", update);
        ro?.disconnect();
        mq.removeEventListener("change", onMq);
      };
    }

    return () => {
      window.removeEventListener("resize", update);
      ro?.disconnect();
    };
  }, []);

  const layoutSpec = resolveScoreLayoutSpecV25(size.width, size.height, size.siteNavRawHeight);

  return {
    width: size.width,
    height: size.height,
    siteNavRawHeight: size.siteNavRawHeight,
    layoutSpec,
    theme,
    reducedMotion,
  };
}
