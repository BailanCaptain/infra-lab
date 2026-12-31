// Chromium can remember a failed dynamic import until navigation. Retry the
// same local playback asset under a fresh URL, without a polling timer.
export function playbackChunk<T>(name: string, load: () => Promise<T>) {
  let retry: URL | undefined;
  let request: Promise<T> | undefined;
  return (): Promise<T> => {
    if (request) return request;
    retry?.searchParams.set("retry", String(Date.now()));
    const pending: Promise<T> = retry ? import(/* @vite-ignore */ retry.href) : load();
    request = pending.catch((error) => {
      request = undefined;
      const href = error instanceof TypeError && error.message.match(/https?:\/\/\S+$/)?.[0];
      if (href && URL.canParse?.(href)) {
        const url = new URL(href);
        const file = url.pathname.split("/").pop();
        if (url.origin === location.origin && file?.startsWith(name) && /\.[jt]sx?$/.test(file)) retry = url;
      }
      throw error;
    });
    return request;
  };
}

// Only one outstanding callback. Positive ids are rAF, negative ids are one-shot ambient ticks.
export interface FrameHost {
  now: () => number;
  request: (f: FrameRequestCallback, delay: number) => number;
  cancel: (id: number) => void;
}
const browser: FrameHost = {
  now: () => performance.now(),
  request: (f, delay) =>
    delay > 0 ? -window.setTimeout(() => f(performance.now()), delay) : requestAnimationFrame(f),
  cancel: (id) => (id < 0 ? window.clearTimeout(-id) : cancelAnimationFrame(id)),
};
export function frameClock(
  tick: (seconds: number, now: number) => boolean | "settling" | "backpressure" | "film",
  status: (hz: number) => void,
  interval: (busy: boolean) => number,
  host: FrameHost = browser,
) {
  let handle: number | null = null,
    last: number | null = null,
    activity = 0,
    paused = false,
    hidden = false,
    closed = false,
    reduced = false,
    busy = false;
  let report = 0,
    count = 0;
  function stop() {
    if (handle !== null) host.cancel(handle);
    handle = last = null;
    count = 0;
    status(0);
  }
  function frame(now: number) {
    handle = null;
    if (closed || hidden || paused) return;
    if (!busy && now - activity >= 8000) {
      stop();
      return;
    }
    const elapsed = last === null ? 0 : Math.max(0, now - last);
    last = now;
    const motion = tick(Math.min(0.1, elapsed * 0.001), now);
    // A shot transition may update its camera synchronously inside tick.
    if (handle !== null) {
      host.cancel(handle);
      handle = null;
    }
    busy = motion !== false;
    if (closed || hidden || paused) return;
    // Follow through to the camera's final frame without starting another
    // eight-second window after the player has already stopped.
    if (motion === true || motion === "film") activity = Math.max(now, activity);
    if (!busy && reduced) {
      stop();
      return;
    }
    // Film-only ticks keep playback active but the HUD counts world submissions.
    // Wait for a retiring frame during backpressure, reserving status(0) for stop().
    if (motion !== "backpressure" && motion !== "film") count++;
    if (now - report >= 500 && count > 0) {
      status((1000 * count) / (now - report));
      count = 0;
      report = now;
    }
    const period = interval(busy);
    const end = host.now();
    // Retire on the last drawable frame before the deadline. Waiting
    // for one more native callback would overshoot it by a refresh.
    const nextFrame = period || Math.min(elapsed, 1000 / 60);
    if (!busy && end - activity + nextFrame >= 8000) {
      stop();
      return;
    }
    const delay = period > 0 ? Math.min(activity + 8000 - end, Math.max(0, period - (end - now))) : 0;
    handle = host.request(frame, delay);
  }
  function wake() {
    if (paused || hidden || closed) return;
    activity = host.now();
    if (last === null) report = activity;
    if (handle !== null) {
      if (handle >= 0) return;
      host.cancel(handle);
    }
    handle = host.request(frame, 0);
  }
  return {
    wake,
    reduce(value: boolean) {
      reduced = value;
      wake();
    },
    pause(value: boolean) {
      if (paused && value) return;
      paused = value;
      if (value) stop();
      else wake();
    },
    hide(value: boolean) {
      hidden = value;
      if (value) stop();
      else wake();
    },
    dispose() {
      closed = true;
      stop();
    },
  };
}
