import { RotateCw } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { preload } from "react-dom";
import { useNavigate } from "react-router";
import basalt from "../../../experiences/pixel-journey/art/basalt.webp?url";
import porcelain from "../../../experiences/pixel-journey/art/porcelain.webp?url";
import type { MountedPixelJourney } from "../../../experiences/pixel-journey/index.js";
import "../../design/studio.css";
import { getTheme, subscribeTheme } from "../../design/theme";

const READY_TIMEOUT_MS = 6000;

function JourneyViewport({ onRetry }: { onRetry: () => void }) {
  const navigate = useNavigate();
  const hostRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef<MountedPixelJourney | null>(null);
  const mountSeqRef = useRef(0);
  const handleNavigateRef = useRef<(href: string) => void>(() => {});

  const [isReady, setIsReady] = useState(false);
  const [isTimedOut, setIsTimedOut] = useState(false);

  const handleNavigate = useCallback(
    (href: string) => {
      if (!href) return;
      if (href.startsWith("#/")) {
        void navigate(href.slice(1));
        return;
      }
      if (href.startsWith("/")) {
        void navigate(href);
        return;
      }
      if (/^https?:\/\//i.test(href)) {
        window.open(href, "_blank", "noopener,noreferrer");
      }
    },
    [navigate],
  );
  handleNavigateRef.current = handleNavigate;

  // Synchronously dispose canvas rAF, ResizeObserver, and window listeners before unmount.
  useLayoutEffect(() => {
    const seq = ++mountSeqRef.current;
    return () => {
      if (mountSeqRef.current === seq) {
        mountSeqRef.current += 1;
      }
      const instance = mountedRef.current;
      mountedRef.current = null;
      if (instance) {
        try {
          instance.dispose();
        } catch {
          // Ignore teardown errors during rapid route transitions.
        }
      }
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const seq = mountSeqRef.current;
    let disposed = false;
    setIsReady(false);
    setIsTimedOut(false);

    const isStale = () => disposed || mountSeqRef.current !== seq;
    const timeoutId = window.setTimeout(() => {
      if (!isStale()) setIsTimedOut(true);
    }, READY_TIMEOUT_MS);

    const initialTheme = getTheme();
    // Start both first-frame images with the lazy player, before it creates the sprite.
    preload(initialTheme === "basalt" ? basalt : porcelain, { as: "image", fetchPriority: "high" });
    preload(`${import.meta.env.BASE_URL}experiences/pixel-journey/jensen_iso8_sheet.png`, { as: "image" });

    import("../../../experiences/pixel-journey/index.js")
      .then((mod) => {
        if (isStale()) return null;
        return mod.mountPixelJourney(host, {
          theme: initialTheme,
          baseUrl: import.meta.env.BASE_URL,
          onReady: () => {
            if (isStale()) return;
            window.clearTimeout(timeoutId);
            setIsTimedOut(false);
            setIsReady(true);
          },
          onNavigate: (href: string) => handleNavigateRef.current(href),
        });
      })
      .then((instance) => {
        if (!instance) return;
        if (isStale()) {
          try {
            instance.dispose();
          } catch {
            // Ignore late dispose errors for superseded mounts.
          }
          return;
        }
        mountedRef.current = instance;
        const currentTheme = getTheme();
        if (currentTheme !== initialTheme) {
          instance.setTheme(currentTheme);
        }
      })
      .catch((error: unknown) => {
        if (isStale()) return;
        window.clearTimeout(timeoutId);
        console.error("[JourneyPage] Failed to mount pixel journey workshop:", error);
        setIsTimedOut(true);
      });

    return () => {
      disposed = true;
      window.clearTimeout(timeoutId);
    };
  }, []);

  useEffect(() => {
    const syncTheme = () => {
      mountedRef.current?.setTheme(getTheme());
    };
    syncTheme();
    return subscribeTheme(syncTheme);
  }, []);

  return (
    <div
      className="experience-viewport"
      data-loading={!isReady ? "true" : undefined}
      data-timeout={isTimedOut ? "true" : undefined}
    >
      <section
        ref={hostRef}
        className="experience-frame"
        data-ready={isReady ? "true" : undefined}
        data-testid="pixel-journey-host"
        aria-label="大模型推理之旅 · 硅基算力工坊巡礼"
      />
      {!isReady && (
        <div
          className={
            isTimedOut
              ? "experience-loading-veil experience-loading-veil-interactive"
              : "experience-loading-veil"
          }
          role="status"
          aria-live="polite"
        >
          {!isTimedOut && (
            <div className="experience-progress-track" aria-hidden="true">
              <span className="experience-progress-fill" />
            </div>
          )}
          {isTimedOut ? (
            <div className="experience-retry-pill">
              <span>工坊载入较慢</span>
              <button type="button" className="experience-retry-btn" onClick={onRetry}>
                <RotateCw size={14} aria-hidden="true" />
                <span>重新加载</span>
              </button>
            </div>
          ) : (
            <span className="experience-loading-pill">
              <span className="experience-loading-dot" aria-hidden="true" />
              正在载入硅基算力工坊…
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function JourneyPage() {
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    document.title = "硅基算力工坊巡礼 · AI Infra";
  }, []);

  const handleRetry = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  return (
    <div className="reader-experience">
      <main className="experience-page experience-journey" id="main-content" tabIndex={-1}>
        <JourneyViewport key={reloadNonce} onRetry={handleRetry} />
      </main>
    </div>
  );
}
