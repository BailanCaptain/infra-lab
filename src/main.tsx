import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { prewarmInitialHashRoute } from "./app/routePreload";
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/700.css";
import "./design/tokens.css";
import { initTheme } from "./design/theme";

initTheme();
if (typeof window !== "undefined") {
  prewarmInitialHashRoute(window.location.hash);
}

const root = document.getElementById("root");
if (!root) throw new Error("#root 不存在");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// 1A font tier: skip CJK WebFont downloads on systems with native multi-weight CJK fonts
// (macOS PingFang SC, HarmonyOS Sans SC, or installed Source Han / Noto Sans CJK) or Save-Data;
// on stock Windows, defer the 4 essential weights (Noto Sans SC 400/600/700 + Noto Serif SC 600)
// until first-screen content and above-the-fold PLATE illustrations finish settling.
const PLATE_SETTLED_EVENT = "wiki:plate-settled";

function hasNativeMultiWeightCjk(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return true;
  if (/\b(?:Macintosh|Mac OS X|HarmonyOS)\b/i.test(navigator.userAgent)) {
    return true;
  }
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    const sample = "推理显存权重算子";
    const candidates = ["Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "HarmonyOS Sans SC"];
    for (const fallback of ["monospace", "serif"] as const) {
      ctx.font = `600 32px ${fallback}`;
      const baseWidth = ctx.measureText(sample).width;
      for (const family of candidates) {
        ctx.font = `600 32px "${family}", ${fallback}`;
        if (Math.abs(ctx.measureText(sample).width - baseWidth) > 0.5) {
          return true;
        }
      }
    }
  } catch {
    return false;
  }
  return false;
}

const loadDeferredFonts = (() => {
  let started = false;
  return () => {
    if (started) return;
    started = true;
    if (hasNativeMultiWeightCjk()) return;
    const scheduleWave2 = () => {
      const runWave2 = () => {
        void import("@fontsource/noto-sans-sc/700.css");
      };
      const win = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      };
      if (typeof win.requestIdleCallback === "function") {
        win.requestIdleCallback(runWave2, { timeout: 900 });
      } else {
        window.setTimeout(runWave2, 180);
      }
    };
    void Promise.all([
      import("@fontsource/noto-sans-sc/400.css"),
      import("@fontsource/noto-sans-sc/600.css"),
      import("@fontsource/noto-serif-sc/600.css"),
    ]).finally(scheduleWave2);
  };
})();

if (typeof window !== "undefined") {
  const scheduleAfterFirstScreen = () => {
    let done = false;
    let maxWaitTimer: number | undefined;
    let settleCheckTimer: number | undefined;
    let idleHandle: number | undefined;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };

    const cleanup = () => {
      window.removeEventListener(PLATE_SETTLED_EVENT, onPlateSettled);
      if (maxWaitTimer !== undefined) window.clearTimeout(maxWaitTimer);
      if (settleCheckTimer !== undefined) window.clearTimeout(settleCheckTimer);
      if (idleHandle !== undefined) win.cancelIdleCallback?.(idleHandle);
    };

    const triggerFonts = () => {
      if (done) return;
      done = true;
      cleanup();
      if (typeof win.requestIdleCallback === "function") {
        idleHandle = win.requestIdleCallback(() => loadDeferredFonts(), { timeout: 600 });
      } else {
        window.setTimeout(() => loadDeferredFonts(), 60);
      }
    };

    const hasLoadingPlates = () => Boolean(document.querySelector('[data-plate-loading="true"]'));

    const onPlateSettled = () => {
      if (!hasLoadingPlates()) triggerFonts();
    };

    window.addEventListener(PLATE_SETTLED_EVENT, onPlateSettled);
    // Hard safety ceiling so slow/offline illustrations never postpone full typography indefinitely.
    maxWaitTimer = window.setTimeout(triggerFonts, 2200);

    // Give lazy route & page chunk a brief window to mount and register any PLATE image preloads.
    const isWikiHash = window.location.hash.startsWith("#/wiki/");
    settleCheckTimer = window.setTimeout(
      () => {
        if (!hasLoadingPlates()) {
          // On wiki article routes, wait slightly longer if article body has not mounted yet.
          if (isWikiHash && !document.querySelector('[data-testid="wiki-body"]')) {
            settleCheckTimer = window.setTimeout(() => {
              if (!hasLoadingPlates()) triggerFonts();
            }, 650);
            return;
          }
          triggerFonts();
        }
      },
      isWikiHash ? 350 : 250,
    );
  };

  if (document.readyState === "complete") {
    scheduleAfterFirstScreen();
  } else {
    window.addEventListener("load", scheduleAfterFirstScreen, { once: true });
  }
}
