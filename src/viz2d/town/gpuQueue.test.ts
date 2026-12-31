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
