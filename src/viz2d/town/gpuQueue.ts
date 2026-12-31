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
  totalMs: number;
  p50Ms: number;
  p95Ms: number;
  samples: number;
  skipped: number;
};
declare global {
  interface Window {
    __TOWN_PERF__?: Perf;
  }
}

/** GPU timings per presented frame, including both panels in split view. */
export function passTimers(gl: WebGL2RenderingContext) {
  const { search, hash } = window.location;
  if (![search, hash.split("?")[1]].some((q) => new URLSearchParams(q).get("perf") === "1")) return;
  const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2") as {
    TIME_ELAPSED_EXT: number;
    GPU_DISJOINT_EXT: number;
  } | null;
  const passes: Pass[] = ["shadow", "solid", "copy", "water", "air", "optics", "final"];
  const pending: Sample[][] = [];
  let frame: Sample[] = [];
  let active: Sample | undefined;
  let outstanding = 0;
  let disposed = false;
  let timings: Perf["ms"] = {};
  const totals: number[] = [];
  let sorted: number[] | undefined;
  function percentile(fraction: number) {
    poll();
    sorted ??= [...totals].sort((a, b) => a - b);
    return sorted[Math.ceil(sorted.length * fraction) - 1] ?? 0;
  }
  const stats: Perf = {
    supported: !!ext,
    get ms() {
      // The last frame can be the only one rendered in reduced-motion mode.
      poll();
      return timings;
    },
    get totalMs() {
      poll();
      return totals.at(-1) ?? 0;
    },
    get p50Ms() {
      return percentile(0.5);
    },
    get p95Ms() {
      return percentile(0.95);
    },
    samples: 0,
    skipped: 0,
  };
  window.__TOWN_PERF__ = stats;
  function endPass() {
    if (!active || !ext) return;
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    frame.push(active);
    active = undefined;
  }
  function release(queries: Sample[]) {
    for (const { query } of queries) gl.deleteQuery(query);
    outstanding -= queries.length;
  }
  function clear() {
    endPass();
    release(frame);
    frame = [];
    for (const queries of pending) release(queries);
    pending.length = 0;
  }
  function publish(queries: Sample[]) {
    const next: Perf["ms"] = {};
    let total = 0;
    for (const { query, pass } of queries) {
      const ns: number = gl.getQueryParameter(query, gl.QUERY_RESULT);
      if (!Number.isFinite(ns) || ns < 0) return;
      const ms = ns / 1e6;
      next[pass] = (next[pass] ?? 0) + ms;
      total += ms;
    }
    timings = next;
    totals.push(total);
    if (totals.length > 120) totals.shift();
    sorted = undefined;
    stats.samples++;
  }
  function poll() {
    if (!ext || !pending.length) return;
    // Check disjoint after availability, before reading any elapsed times.
    let ready = 0;
    for (const queries of pending) {
      if (!queries.every(({ query }) => gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE))) break;
      ready++;
    }
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      clear();
      return;
    }
    for (const queries of pending.splice(0, ready)) {
      publish(queries);
      release(queries);
    }
  }
  return {
    stats,
    begin(pass: Pass) {
      endPass();
      // At most four panels outstanding, even if the driver stops reporting results.
      if (!ext || disposed || outstanding >= 4 * passes.length) return;
      const query = gl.createQuery();
      if (!query) return;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      active = { pass, query };
      outstanding++;
    },
    end(panels: 1 | 2 = 1) {
      endPass();
      if (
        frame.length === panels * passes.length &&
        frame.every(({ pass }, i) => pass === passes[i % passes.length])
      )
        pending.push(frame);
      else release(frame);
      frame = [];
    },
    poll,
    dispose() {
      disposed = true;
      clear();
      totals.length = 0;
      sorted = undefined;
      if (window.__TOWN_PERF__ === stats) delete window.__TOWN_PERF__;
    },
  };
}
