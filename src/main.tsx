import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/700.css";
import "./design/tokens.css";
import { initTheme } from "./design/theme";

initTheme();

const root = document.getElementById("root");
if (!root) throw new Error("#root 不存在");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Defer full CJK font slices (keeping all 7 weights so final typography is 100% identical)
// until first-screen content and any above-the-fold PLATE illustrations finish settling,
// preventing 100+ VeryHigh-priority .woff2 requests from starving Low-priority SVG <image> loads.
const PLATE_SETTLED_EVENT = "wiki:plate-settled";

const loadDeferredFonts = (() => {
  let started = false;
  return () => {
    if (started) return;
    started = true;
    const scheduleWave2 = () => {
      const runWave2 = () => {
        void Promise.all([
          import("@fontsource/noto-sans-sc/500.css"),
          import("@fontsource/noto-sans-sc/700.css"),
          import("@fontsource/noto-serif-sc/500.css"),
        ]);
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
      import("@fontsource/jetbrains-mono/600.css"),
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
