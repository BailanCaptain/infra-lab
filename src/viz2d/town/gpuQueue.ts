/** Limit the number of complete panels/frames waiting on the GPU. A failed
 * fence must never block presentation. rAF supplies the implicit flush. */
export function frameQueue(gl: WebGL2RenderingContext) {
  const pending: WebGLSync[] = [];
  return {
    canDraw() {
      while (pending.length) {
        const head = pending[0]!;
        if (gl.clientWaitSync(head, 0, 0) === gl.TIMEOUT_EXPIRED) break;
        gl.deleteSync(head);
        pending.shift();
      }
      return pending.length < 2;
    },
    submitted() {
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (fence) pending.push(fence);
    },
    dispose() {
      for (const sync of pending) gl.deleteSync(sync);
      pending.length = 0;
    },
  };
}

type Pass = "shadow" | "solid" | "copy" | "water" | "air" | "optics" | "final";
type Sample = { pass: Pass; query: WebGLQuery };
type Perf = {
  supported: boolean;
  ms: Partial<Record<Pass, number>>;
  samples: number;
  skipped: number;
};
declare global {
  interface Window {
    __TOWN_PERF__?: Perf;
  }
}

/** Optional GPU timings in ms per panel. No queries or extension lookup outside ?perf=1. */
export function passTimers(gl: WebGL2RenderingContext) {
  const { search, hash } = window.location;
  if (![search, hash.split("?")[1]].some((q) => new URLSearchParams(q).get("perf") === "1")) return;
  const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2") as {
    TIME_ELAPSED_EXT: number;
    GPU_DISJOINT_EXT: number;
  } | null;
  const timings: Perf["ms"] = {};
  const stats: Perf = {
    supported: !!ext,
    get ms() {
      // The last panel can be the only one rendered in reduced-motion mode.
      poll();
      return timings;
    },
    samples: 0,
    skipped: 0,
  };
  window.__TOWN_PERF__ = stats;
  const pending: Sample[] = [];
  let active: Sample | undefined;
  function end() {
    if (!active || !ext) return;
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    pending.push(active);
    active = undefined;
  }
  function clear() {
    for (const { query } of pending) gl.deleteQuery(query);
    pending.length = 0;
  }
  function poll() {
    if (!ext || !pending.length) return;
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      clear();
      return;
    }
    while (pending.length) {
      const { query, pass } = pending[0]!;
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
      const ms = Number(gl.getQueryParameter(query, gl.QUERY_RESULT)) / 1e6;
      gl.deleteQuery(query);
      pending.shift();
      if (!Number.isFinite(ms) || ms < 0) continue;
      timings[pass] = ms;
      if (pass === "final") stats.samples++;
    }
  }
  return {
    stats,
    begin(pass: Pass) {
      end();
      // At most four panels outstanding, even if the driver stops reporting results.
      if (!ext || pending.length >= 28) return;
      const query = gl.createQuery();
      if (!query) return;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      active = { pass, query };
    },
    end,
    poll,
    dispose() {
      end();
      clear();
      if (window.__TOWN_PERF__ === stats) delete window.__TOWN_PERF__;
    },
  };
}
