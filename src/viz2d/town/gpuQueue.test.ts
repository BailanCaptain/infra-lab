import { afterEach, expect, it, vi } from "vitest";
import { frameQueue, passTimers } from "./gpuQueue";

afterEach(() => vi.unstubAllGlobals());

it("stops at two in-flight frames, never waits, and retires every fence once", () => {
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 1,
    TIMEOUT_EXPIRED: 2,
    CONDITION_SATISFIED: 3,
    WAIT_FAILED: 4,
    fenceSync: vi.fn().mockReturnValueOnce("a").mockReturnValueOnce("b").mockReturnValueOnce("c"),
    clientWaitSync: vi.fn().mockReturnValue(2),
    deleteSync: vi.fn(),
  };
  const queue = frameQueue(gl as unknown as WebGL2RenderingContext);
  queue.submitted();
  expect(queue.canDraw()).toBe(true);
  queue.submitted();
  expect(queue.canDraw()).toBe(false);
  expect(gl.deleteSync).not.toHaveBeenCalled();
  gl.clientWaitSync.mockReturnValueOnce(gl.CONDITION_SATISFIED);
  expect(queue.canDraw()).toBe(true);
  queue.submitted();
  gl.clientWaitSync.mockReturnValueOnce(gl.WAIT_FAILED);
  expect(queue.canDraw()).toBe(true);
  queue.dispose();
  queue.dispose();
  expect(gl.fenceSync.mock.calls).toEqual([
    [1, 0],
    [1, 0],
    [1, 0],
  ]);
  expect(gl.clientWaitSync.mock.calls.every(([, flags, timeout]) => flags === 0 && timeout === 0)).toBe(true);
  expect(gl.deleteSync.mock.calls).toEqual([["a"], ["b"], ["c"]]);
});

it("does not enable queries by default, times non-overlapping passes and discards disjoint GPU samples", () => {
  const gl = {
    QUERY_RESULT_AVAILABLE: 1,
    QUERY_RESULT: 2,
    getExtension: vi.fn(() => ({ TIME_ELAPSED_EXT: 3, GPU_DISJOINT_EXT: 4 })),
    createQuery: vi.fn(() => ({})),
    deleteQuery: vi.fn(),
    beginQuery: vi.fn(),
    endQuery: vi.fn(),
    getParameter: vi.fn(() => false),
    getQueryParameter: vi.fn((_q: unknown, id: number): boolean | number => (id === 1 ? true : 1_500_000)),
  };
  const context = gl as unknown as WebGL2RenderingContext;
  vi.stubGlobal("window", { location: { search: "", hash: "#/journey" } });
  expect(passTimers(context)).toBeUndefined();
  expect(gl.getExtension).not.toHaveBeenCalled();
  expect("__TOWN_PERF__" in window).toBe(false);
  window.location.hash = "#/journey?chapter=18&perf=1";
  const times = passTimers(context)!;
  for (const pass of ["shadow", "solid", "copy", "water", "air", "optics", "final"] as const)
    times.begin(pass);
  times.end();
  for (let i = 0; i < 6; i++)
    expect(gl.endQuery.mock.invocationCallOrder[i]).toBeLessThan(
      gl.beginQuery.mock.invocationCallOrder[i + 1]!,
    );
  gl.getQueryParameter.mockReturnValueOnce(false);
  times.poll();
  expect(gl.getQueryParameter).toHaveBeenCalledTimes(1);
  expect(times.stats.samples).toBe(0);
  // Reading diagnostics after the last frame drains the now-ready queries.
  expect(Object.values(window.__TOWN_PERF__!.ms)).toEqual(Array(7).fill(1.5));
  expect(times.stats.samples).toBe(1);
  times.begin("final");
  times.end();
  gl.getParameter.mockReturnValueOnce(true);
  times.poll();
  expect(times.stats.samples).toBe(1);
  times.begin("shadow");
  times.dispose();
  expect(gl.deleteQuery).toHaveBeenCalledTimes(9);
  expect(window.__TOWN_PERF__).toBeUndefined();
});

const passes = ["shadow", "solid", "copy", "water", "air", "optics", "final"] as const;
type Query = { ready: boolean; ns: number | null };

function harness(supported = true) {
  vi.stubGlobal("window", { location: { search: "?perf=1", hash: "" } });
  const queries: Query[] = [];
  const gl = {
    QUERY_RESULT_AVAILABLE: 1,
    QUERY_RESULT: 2,
    getExtension: () => (supported ? { TIME_ELAPSED_EXT: 3, GPU_DISJOINT_EXT: 4 } : null),
    createQuery: vi.fn((): Query | null => {
      const query = { ready: true, ns: 1_000_000 };
      queries.push(query);
      return query;
    }),
    deleteQuery: vi.fn(),
    beginQuery: vi.fn(),
    endQuery: vi.fn(),
    getParameter: vi.fn(() => false),
    getQueryParameter: vi.fn((query: Query, id: number) => (id === 1 ? query.ready : query.ns)),
  };
  const timers = passTimers(gl as unknown as WebGL2RenderingContext)!;
  function submit(ms = 1, panels: 1 | 2 = 1) {
    const start = queries.length;
    for (let i = 0; i < panels; i++) for (const pass of passes) timers.begin(pass);
    timers.end(panels);
    const frame = queries.slice(start);
    for (const query of frame) query.ns = ms * 1e6;
    return frame;
  }
  return { gl, timers, stats: window.__TOWN_PERF__!, submit, queries };
}

it("publishes only fully resolved frames, summing each pass across both panels", () => {
  const { timers, stats, gl, submit } = harness();
  submit(1.5);
  expect(stats.totalMs).toBe(10.5);
  expect(stats.samples).toBe(1);
  const twin = submit(2, 2);
  twin[7]!.ns = 3_000_000;
  twin[13]!.ready = false;
  gl.getQueryParameter.mockClear();
  timers.poll();
  expect(stats.totalMs).toBe(10.5);
  expect(Object.values(stats.ms)).toEqual(Array(7).fill(1.5));
  expect(stats.samples).toBe(1);
  expect(gl.getQueryParameter.mock.calls.every(([, id]) => id === gl.QUERY_RESULT_AVAILABLE)).toBe(true);
  twin[13]!.ready = true;
  expect(stats.p95Ms).toBe(29);
  expect(stats.totalMs).toBe(29);
  expect(Object.values(stats.ms)).toEqual([5, 4, 4, 4, 4, 4, 4]);
  expect(stats.samples).toBe(2);
  expect(gl.deleteQuery).toHaveBeenCalledTimes(21);
});

it("drops all outstanding frames on disjoint and preserves the last valid snapshot", () => {
  const { timers, stats, gl, submit } = harness();
  submit();
  timers.poll();
  submit(2);
  submit(3)[5]!.ready = false;
  gl.getParameter.mockReturnValueOnce(true);
  timers.poll();
  expect(gl.deleteQuery).toHaveBeenCalledTimes(21);
  submit(4);
  expect(stats.p50Ms).toBe(7);
  expect(stats.p95Ms).toBe(28);
  expect(stats.samples).toBe(2);
});

it("rejects missing, duplicated, failed and invalid query results without mixing adjacent frames", () => {
  const { timers, stats, gl, submit, queries } = harness();
  submit();
  for (const pass of passes.slice(1)) timers.begin(pass);
  timers.end();
  for (const pass of passes) timers.begin(pass === "solid" ? "shadow" : pass);
  timers.end();
  gl.createQuery.mockReturnValueOnce(null);
  submit(4);
  timers.poll();
  for (const ns of [NaN, Infinity, -1, null]) submit(5)[2]!.ns = ns;
  timers.poll();
  expect(stats.samples).toBe(1);
  expect(stats.totalMs).toBe(7);
  expect(stats.p95Ms).toBe(7);
  expect(Object.values(stats.ms)).toEqual(Array(7).fill(1));
  expect(gl.deleteQuery).toHaveBeenCalledTimes(queries.length);
});

it("keeps nearest-rank percentiles over the latest 120 complete frames and a lifetime sample count", () => {
  const { timers, stats, submit } = harness();
  for (let i = 135; i > 0; i--) {
    submit(i);
    timers.poll();
  }
  expect(stats.samples).toBe(135);
  expect(stats.totalMs).toBe(7);
  expect(stats.p50Ms).toBe(60 * 7);
  expect(stats.p95Ms).toBe(114 * 7);
});

it("bounds outstanding queries and releases pending and active queries exactly once", () => {
  const { gl, submit, queries, timers, stats } = harness();
  for (let i = 0; i < 6; i++) submit();
  expect(queries).toHaveLength(28);
  queries[7]!.ready = false;
  timers.poll();
  expect(stats.samples).toBe(1);
  timers.begin("shadow");
  timers.begin("solid");
  timers.dispose();
  timers.dispose();
  expect(queries).toHaveLength(30);
  expect(gl.endQuery).toHaveBeenCalledTimes(30);
  expect(gl.deleteQuery).toHaveBeenCalledTimes(30);
  expect(new Set(gl.deleteQuery.mock.calls.map(([query]) => query))).toEqual(new Set(queries));
  expect("__TOWN_PERF__" in window).toBe(false);
});

it("provides zeroed diagnostics without creating queries when the extension is unavailable", () => {
  const { gl, stats, submit, timers } = harness(false);
  submit();
  expect(stats).toMatchObject({
    supported: false,
    ms: {},
    samples: 0,
    skipped: 0,
    totalMs: 0,
    p50Ms: 0,
    p95Ms: 0,
  });
  expect(gl.createQuery).not.toHaveBeenCalled();
  expect(gl.getParameter).not.toHaveBeenCalled();
  timers.dispose();
  expect("__TOWN_PERF__" in window).toBe(false);
});
