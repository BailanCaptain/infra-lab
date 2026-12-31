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
  tick: (seconds: number) => boolean | "settling" | "backpressure",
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
    const motion = tick(Math.min(0.1, elapsed * 0.001));
    // A shot transition may update its camera synchronously inside tick.
    if (handle !== null) {
      host.cancel(handle);
      handle = null;
    }
    busy = motion !== false;
    if (closed || hidden || paused) return;
    // Follow through to the camera's final frame without starting another
    // eight-second window after the player has already stopped.
    if (motion === true) activity = Math.max(now, activity);
    if (!busy && reduced) {
      stop();
      return;
    }
    // Keep polling for the final pose even in reduced-motion mode. Only
    // submitted frames count towards the HUD's rate, while a pure-backpressure
    // window waits for a retiring frame so `status(0)` stays reserved for `stop()`.
    if (motion !== "backpressure") count++;
    if (now - report >= 500 && (count > 0 || motion !== "backpressure")) {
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
