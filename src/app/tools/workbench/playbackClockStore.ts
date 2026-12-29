import { useSyncExternalStore } from "react";

export interface PlaybackClockSnapshot {
  readonly clockMs: number;
  readonly durationMs: number;
  readonly playing: boolean;
  readonly speed: number;
}

export interface PlaybackClockStore {
  readonly getSnapshot: () => PlaybackClockSnapshot;
  readonly getServerSnapshot: () => PlaybackClockSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  readonly setClock: (ms: number) => void;
  readonly seek: (ms: number) => void;
  readonly setPlaying: (next: boolean | ((prev: boolean) => boolean)) => void;
  readonly togglePlay: () => void;
  readonly setSpeed: (next: number | ((prev: number) => number)) => void;
  readonly setDuration: (durationMs: number) => void;
  readonly reset: (
    clockMs: number,
    options?: { readonly playing?: boolean; readonly durationMs?: number },
  ) => void;
  /** Re-entrant pause + rAF cancellation safe for React 19 StrictMode effect cleanup. */
  readonly stop: () => void;
  readonly dispose: () => void;
}

export interface CreatePlaybackClockStoreOptions {
  readonly initialClockMs?: number;
  readonly durationMs: number;
  readonly initialSpeed?: number;
  readonly initialPlaying?: boolean;
  /** Minimum elapsed wall-clock ms between rAF state emissions (0 = every rAF). */
  readonly minFrameIntervalMs?: number;
  /** Clamp per-frame wall-clock delta (ms) to prevent large jumps after backgrounding. */
  readonly maxDeltaMs?: number;
}

function clampClock(ms: number, durationMs: number): number {
  const safeDur = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.min(safeDur, ms));
}

/**
 * React-19 StrictMode-safe external playback clock store for Stage 02 (`useSyncExternalStore`).
 * Isolates 60fps `requestAnimationFrame` clock updates to leaf subscribers so shell toolbars,
 * `SettingsDrawer`, and static charts/tables execute zero React renders during playback.
 */
export function createPlaybackClockStore(options: CreatePlaybackClockStoreOptions): PlaybackClockStore {
  const minFrameIntervalMs = Math.max(0, options.minFrameIntervalMs ?? 0);
  const maxDeltaMs = Math.max(16, options.maxDeltaMs ?? 100);
  const initialDuration = Math.max(1, Number.isFinite(options.durationMs) ? options.durationMs : 1);
  const initialSpeed =
    Number.isFinite(options.initialSpeed) && (options.initialSpeed ?? 0) > 0 ? options.initialSpeed! : 1;

  const serverSnapshot: PlaybackClockSnapshot = Object.freeze({
    clockMs: clampClock(options.initialClockMs ?? 0, initialDuration),
    durationMs: initialDuration,
    playing: Boolean(options.initialPlaying),
    speed: initialSpeed,
  });

  let snapshot: PlaybackClockSnapshot = serverSnapshot;
  const listeners = new Set<() => void>();
  let rafId = 0;
  let lastTs = 0;
  let disposed = false;

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const stopLoop = () => {
    if (rafId !== 0 && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
    }
    rafId = 0;
    lastTs = 0;
  };

  const updateSnapshot = (next: PlaybackClockSnapshot) => {
    if (
      next.clockMs === snapshot.clockMs &&
      next.durationMs === snapshot.durationMs &&
      next.playing === snapshot.playing &&
      next.speed === snapshot.speed
    ) {
      return;
    }
    snapshot = Object.freeze(next);
    emit();
  };

  const tick = (now: number) => {
    rafId = 0;
    if (disposed || !snapshot.playing) return;
    if (typeof document !== "undefined" && document.hidden) {
      lastTs = 0;
      return;
    }
    if (lastTs === 0) {
      lastTs = now;
      rafId = requestAnimationFrame(tick);
      return;
    }
    const elapsed = now - lastTs;
    if (elapsed >= minFrameIntervalMs) {
      const dt = Math.min(maxDeltaMs, Math.max(0, elapsed));
      lastTs = now;
      const nextClock = snapshot.clockMs + dt * snapshot.speed;
      if (nextClock >= snapshot.durationMs) {
        updateSnapshot({
          ...snapshot,
          clockMs: snapshot.durationMs,
          playing: false,
        });
        stopLoop();
        return;
      }
      updateSnapshot({
        ...snapshot,
        clockMs: nextClock,
      });
    }
    if (!disposed && snapshot.playing && typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(tick);
    }
  };

  const startLoop = () => {
    if (disposed || rafId !== 0 || typeof requestAnimationFrame !== "function") return;
    if (typeof document !== "undefined" && document.hidden) {
      lastTs = 0;
      return;
    }
    lastTs = 0;
    rafId = requestAnimationFrame(tick);
  };

  const handleVisibilityChange = () => {
    if (disposed) return;
    if (typeof document !== "undefined" && document.hidden) {
      stopLoop();
    } else if (snapshot.playing) {
      startLoop();
    }
  };
  let visibilityBound = false;
  const ensureVisibilityListener = () => {
    if (visibilityBound || typeof document === "undefined") return;
    document.addEventListener("visibilitychange", handleVisibilityChange);
    visibilityBound = true;
  };
  const removeVisibilityListener = () => {
    if (!visibilityBound || typeof document === "undefined") return;
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    visibilityBound = false;
  };

  const syncLoop = () => {
    if (snapshot.playing && !disposed) {
      ensureVisibilityListener();
      startLoop();
    } else {
      stopLoop();
      removeVisibilityListener();
    }
  };

  if (snapshot.playing) {
    syncLoop();
  }

  return {
    getSnapshot: () => snapshot,
    getServerSnapshot: () => serverSnapshot,
    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setClock(ms) {
      if (disposed) return;
      const clamped = clampClock(ms, snapshot.durationMs);
      const stillPlaying = snapshot.playing && clamped < snapshot.durationMs;
      updateSnapshot({
        ...snapshot,
        clockMs: clamped,
        playing: stillPlaying,
      });
      syncLoop();
    },
    seek(ms) {
      if (disposed) return;
      const clamped = clampClock(ms, snapshot.durationMs);
      updateSnapshot({
        ...snapshot,
        clockMs: clamped,
        playing: false,
      });
      syncLoop();
    },
    setPlaying(next) {
      if (disposed) return;
      const wantPlay = typeof next === "function" ? next(snapshot.playing) : next;
      const nextClock = wantPlay && snapshot.clockMs >= snapshot.durationMs ? 0 : snapshot.clockMs;
      updateSnapshot({
        ...snapshot,
        clockMs: nextClock,
        playing: wantPlay,
      });
      syncLoop();
    },
    togglePlay() {
      if (disposed) return;
      const wantPlay = !snapshot.playing;
      const nextClock = wantPlay && snapshot.clockMs >= snapshot.durationMs ? 0 : snapshot.clockMs;
      updateSnapshot({
        ...snapshot,
        clockMs: nextClock,
        playing: wantPlay,
      });
      syncLoop();
    },
    setSpeed(next) {
      if (disposed) return;
      const raw = typeof next === "function" ? next(snapshot.speed) : next;
      if (!Number.isFinite(raw) || raw <= 0) return;
      updateSnapshot({
        ...snapshot,
        speed: raw,
      });
    },
    setDuration(durationMs) {
      if (disposed) return;
      const safeDur = Math.max(1, Number.isFinite(durationMs) ? durationMs : 1);
      const clampedClock = clampClock(snapshot.clockMs, safeDur);
      const stillPlaying = snapshot.playing && clampedClock < safeDur;
      updateSnapshot({
        ...snapshot,
        durationMs: safeDur,
        clockMs: clampedClock,
        playing: stillPlaying,
      });
      syncLoop();
    },
    reset(clockMs, opts) {
      if (disposed) return;
      const safeDur =
        opts?.durationMs !== undefined
          ? Math.max(1, Number.isFinite(opts.durationMs) ? opts.durationMs : 1)
          : snapshot.durationMs;
      const clampedClock = clampClock(clockMs, safeDur);
      const nextPlaying = opts?.playing !== undefined ? opts.playing : snapshot.playing;
      updateSnapshot({
        ...snapshot,
        durationMs: safeDur,
        clockMs: clampedClock,
        playing: nextPlaying && clampedClock < safeDur,
      });
      syncLoop();
    },
    stop() {
      stopLoop();
      removeVisibilityListener();
      if (!disposed && snapshot.playing) {
        updateSnapshot({
          ...snapshot,
          playing: false,
        });
      }
    },
    dispose() {
      disposed = true;
      stopLoop();
      removeVisibilityListener();
      listeners.clear();
    },
  };
}

export function usePlaybackClock(store: PlaybackClockStore): PlaybackClockSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
}
