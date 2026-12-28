import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ArtSource } from "../../viz2d/town/atlas";
import type { Backend } from "../../viz2d/town/canvas2d";
import type { TownStatus } from "../../viz2d/town/stage";

const poolMocks = vi.hoisted(() => ({
  acquireCanvasSlot: vi.fn(),
  clearFrozenSnapshot: vi.fn(),
  releaseCanvasSlot: vi.fn(),
  touchCanvasSlot: vi.fn(),
}));

const fuseMocks = vi.hoisted(() => ({
  tier: "L0" as "L0" | "L1" | "L2" | "L3",
  losses: 0,
}));

const backendMocks = vi.hoisted(() => ({
  webglCount: 0,
  cpuCount: 0,
  cpuDraws: 0,
  lastWebglTier: undefined as string | undefined,
  fireContextLostOnDispose: true,
  allowWebglContext: true,
}));

vi.mock("../wiki/scene-engine/canvasSlotPool", () => ({
  acquireCanvasSlot: poolMocks.acquireCanvasSlot,
  clearFrozenSnapshot: poolMocks.clearFrozenSnapshot,
  releaseCanvasSlot: poolMocks.releaseCanvasSlot,
  touchCanvasSlot: poolMocks.touchCanvasSlot,
}));

vi.mock("../wiki/scene-engine/gpuFuse", () => ({
  probeGpuTier: () => fuseMocks.tier,
  recommendedDpr: (t: string) => (t === "L0" ? 2 : t === "L1" ? 1.5 : 1),
  createFrameFuse: (initial: "L0" | "L1" | "L2" | "L3") => {
    let cur = initial;
    fuseMocks.losses = 0;
    return {
      getTier: () => cur,
      resetStreak: () => {},
      recordFrame: () => cur,
      recordContextLoss: () => {
        fuseMocks.losses += 1;
        if (fuseMocks.losses >= 2) cur = "L3";
        return cur;
      },
    };
  },
}));

vi.mock("../../viz2d/town/webgl", () => ({
  webgl: (
    _art: ArtSource,
    canvas: HTMLCanvasElement,
    _ctx: WebGL2RenderingContext,
    options?: { tier?: string; onAtlasReady?: () => void },
  ): Backend => {
    backendMocks.webglCount += 1;
    backendMocks.lastWebglTier = options?.tier;
    // Simulate synchronous onAtlasReady fired inside villageProps/storybookVillage during construction.
    options?.onAtlasReady?.();
    return {
      canvas,
      resize: vi.fn(),
      draw: vi.fn(),
      setTier: vi.fn(),
      dispose: vi.fn((lose = true) => {
        if (lose && backendMocks.fireContextLostOnDispose) {
          canvas.dispatchEvent(new Event("webglcontextlost"));
        }
      }),
    };
  },
}));

vi.mock("../../viz2d/town/canvas2d", () => ({
  canvas2d: (): Backend => {
    backendMocks.cpuCount += 1;
    const canvas = createStubCanvas();
    return {
      canvas,
      resize: vi.fn(),
      draw: vi.fn(() => {
        backendMocks.cpuDraws += 1;
      }),
      dispose: vi.fn(),
    };
  },
}));

type StubCanvas = EventTarget & {
  width: number;
  height: number;
  dataset: Record<string, string>;
  removed: boolean;
  remove(): void;
  getContext(kind: string): object | null;
};

function createStubCanvas(): HTMLCanvasElement {
  const target = new EventTarget() as StubCanvas;
  target.width = 0;
  target.height = 0;
  target.dataset = {};
  target.removed = false;
  target.remove = () => {
    target.removed = true;
  };
  target.getContext = (kind: string) => (kind === "webgl2" && backendMocks.allowWebglContext ? {} : null);
  return target as unknown as HTMLCanvasElement;
}

function createStubHost() {
  const target = new EventTarget() as EventTarget & {
    clientWidth: number;
    clientHeight: number;
    isConnected: boolean;
    dataset: Record<string, string>;
    style: { cursor: string };
    children: unknown[];
    replaceChildren: (...nodes: unknown[]) => void;
    focus: () => void;
    getBoundingClientRect: () => { left: number; top: number; width: number; height: number };
  };
  target.clientWidth = 1440;
  target.clientHeight = 900;
  target.isConnected = true;
  target.dataset = {};
  target.style = { cursor: "" };
  target.children = [];
  target.replaceChildren = (...nodes: unknown[]) => {
    target.children = [...nodes];
  };
  target.focus = () => {};
  target.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1440, height: 900 });
  return target as unknown as HTMLElement & { children: unknown[]; dataset: Record<string, string> };
}

import { openTown } from "./mount";

describe("openTown / mountStage WebGL slot eviction & recovery", () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origResizeObserver = globalThis.ResizeObserver;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;

  let rafQueue: FrameRequestCallback[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    fuseMocks.tier = "L0";
    fuseMocks.losses = 0;
    backendMocks.webglCount = 0;
    backendMocks.cpuCount = 0;
    backendMocks.cpuDraws = 0;
    backendMocks.lastWebglTier = undefined;
    backendMocks.fireContextLostOnDispose = true;
    backendMocks.allowWebglContext = true;
    rafQueue = [];

    const winTarget = new EventTarget();
    const docTarget = new EventTarget();
    const scheduleRaf = (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    };
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: Object.assign(winTarget, {
        matchMedia: () => Object.assign(new EventTarget(), { matches: true }),
        requestAnimationFrame: scheduleRaf,
        cancelAnimationFrame: () => {},
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      }),
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: Object.assign(docTarget, {
        hidden: false,
        documentElement: { dataset: { theme: "porcelain" } },
        createElement: () => createStubCanvas(),
        querySelector: () => null,
      }),
    });
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      value: class {
        observe() {}
        disconnect() {}
      },
    });
    Object.defineProperty(globalThis, "requestAnimationFrame", {
      configurable: true,
      value: scheduleRaf,
    });
    Object.defineProperty(globalThis, "cancelAnimationFrame", {
      configurable: true,
      value: () => {},
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "window", { configurable: true, value: origWindow });
    Object.defineProperty(globalThis, "document", { configurable: true, value: origDocument });
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      value: origResizeObserver,
    });
    Object.defineProperty(globalThis, "requestAnimationFrame", {
      configurable: true,
      value: origRaf,
    });
    Object.defineProperty(globalThis, "cancelAnimationFrame", {
      configurable: true,
      value: origCancelRaf,
    });
  });

  it("evicts WebGL transiently without locking L3, preserves frozen snapshot, and remounts WebGL on restore", () => {
    const host = createStubHost();
    const statuses: TownStatus[] = [];
    const stage = openTown(host, {} as ArtSource, (s) => statuses.push(s));

    expect(poolMocks.acquireCanvasSlot).toHaveBeenCalledTimes(1);
    expect(backendMocks.webglCount).toBe(1);
    expect(backendMocks.lastWebglTier).toBe("L0");
    expect(host.dataset.tier).toBe("L0");

    // Simulate canvasSlotPool capturing snapshot and evicting Town.
    const slotArg = poolMocks.acquireCanvasSlot.mock.calls[0]![0] as { evict: () => void };
    const firstCanvas = host.children[0] as unknown as StubCanvas;
    slotArg.evict();

    // Must NOT clear frozen snapshot, must NOT call onLoss / lock L3, must NOT replace host with CPU canvas!
    expect(poolMocks.clearFrozenSnapshot).not.toHaveBeenCalled();
    expect(fuseMocks.losses).toBe(0);
    expect(backendMocks.cpuCount).toBe(0);
    expect(firstCanvas.removed).toBe(true);
    expect(statuses.at(-1)?.tier).toBe("L0");

    // Re-engaging restores WebGL at preserved L0 tier and re-acquires slot!
    const remounted = stage.restore();
    expect(remounted).toBe(true);
    expect(poolMocks.acquireCanvasSlot).toHaveBeenCalledTimes(2);
    expect(backendMocks.webglCount).toBe(2);
    expect(backendMocks.lastWebglTier).toBe("L0");
    expect(host.dataset.tier).toBe("L0");

    stage.dispose();
  });

  it("skips acquireCanvasSlot completely when initial GPU tier is L3", async () => {
    fuseMocks.tier = "L3";
    const host = createStubHost();
    const stage = openTown(host, {} as ArtSource, () => {});
    expect(poolMocks.acquireCanvasSlot).not.toHaveBeenCalled();
    expect(backendMocks.webglCount).toBe(0);
    await vi.waitFor(() => {
      expect(backendMocks.cpuCount).toBe(1);
    });
    stage.dispose();
  });

  it("still permanently locks L3 and releases slot after two real GPU context losses", () => {
    const host = createStubHost();
    const statuses: TownStatus[] = [];
    const stage = openTown(host, {} as ArtSource, (s) => statuses.push(s));
    const canvas = host.children[0] as unknown as EventTarget;

    canvas.dispatchEvent(new Event("webglcontextlost"));
    expect(fuseMocks.losses).toBe(1);
    expect(statuses.at(-1)?.tier).toBe("L0");

    canvas.dispatchEvent(new Event("webglcontextlost"));
    expect(fuseMocks.losses).toBe(2);
    expect(statuses.at(-1)?.tier).toBe("L3");
    expect(host.dataset.tier).toBe("L3");
    expect(poolMocks.releaseCanvasSlot).toHaveBeenCalledTimes(1);

    stage.dispose();
  });

  it("evicts cleanly during pending webglcontextlost so restored cannot bypass onAcquireSlot", async () => {
    const host = createStubHost();
    const stage = openTown(host, {} as ArtSource, () => {});
    const slotArg = poolMocks.acquireCanvasSlot.mock.calls[0]![0] as { evict: () => void };
    const firstCanvas = host.children[0] as unknown as EventTarget;

    // 1st real context loss -> gl cleared, temporary CPU shown, tier still L0, slot still held.
    firstCanvas.dispatchEvent(new Event("webglcontextlost"));
    expect(fuseMocks.losses).toBe(1);
    await vi.waitFor(() => {
      expect(backendMocks.cpuCount).toBe(1);
    });

    // Pool evicts Town before webglcontextrestored arrives.
    slotArg.evict();

    // Late webglcontextrestored on old canvas MUST NOT bypass slot acquisition!
    firstCanvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(backendMocks.webglCount).toBe(1);
    expect(poolMocks.acquireCanvasSlot).toHaveBeenCalledTimes(1);

    // Re-engaging re-acquires slot and remounts WebGL cleanly.
    expect(stage.restore()).toBe(true);
    expect(poolMocks.acquireCanvasSlot).toHaveBeenCalledTimes(2);
    expect(backendMocks.webglCount).toBe(2);

    stage.dispose();
  });

  it("unfreezes frameClock when WebGL remount fails and falls back to permanent L3 CPU", async () => {
    const host = createStubHost();
    const statuses: TownStatus[] = [];
    const stage = openTown(host, {} as ArtSource, (s) => statuses.push(s));
    const slotArg = poolMocks.acquireCanvasSlot.mock.calls[0]![0] as { evict: () => void };

    slotArg.evict();
    rafQueue.length = 0;

    // Next WebGL2 acquisition fails -> permanent L3 fallback must unhide clock and draw CPU frames!
    backendMocks.allowWebglContext = false;
    expect(stage.restore()).toBe(false);
    expect(statuses.at(-1)?.tier).toBe("L3");
    await vi.waitFor(() => {
      expect(backendMocks.cpuCount).toBe(1);
    });
    expect(poolMocks.releaseCanvasSlot).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(rafQueue.length).toBeGreaterThan(0);
    });

    while (rafQueue.length > 0) {
      const frame = rafQueue.pop()!;
      frame(16.7);
    }
    expect(backendMocks.cpuDraws).toBeGreaterThanOrEqual(1);

    stage.dispose();
  });

  it("unhides frameClock when webglcontextrestored fires before async Canvas2D fallback resolves", () => {
    const host = createStubHost();
    const stage = openTown(host, {} as ArtSource, () => {});
    const canvas = host.children[0] as unknown as EventTarget;

    // Context loss starts async Canvas2D fallback and hides the clock.
    canvas.dispatchEvent(new Event("webglcontextlost"));
    rafQueue.length = 0;

    // Synchronous context restoration before Canvas2D loads must unhide the clock and schedule rAF!
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(backendMocks.webglCount).toBe(2);
    expect(rafQueue.length).toBeGreaterThan(0);

    stage.dispose();
  });
});
