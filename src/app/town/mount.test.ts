import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ArtSource } from "../../viz2d/town/atlas";
import type { Backend } from "../../viz2d/town/canvas2d";
import type { TownGuide, TownStatus } from "../../viz2d/town/stage";

const poolMocks = vi.hoisted(() => ({
  acquireCanvasSlot: vi.fn(),
  clearFrozenSnapshot: vi.fn(),
  releaseCanvasSlot: vi.fn(),
  touchCanvasSlot: vi.fn(),
}));

const fuseMocks = vi.hoisted(() => ({
  tier: "L0" as "L0" | "L1" | "L2" | "L3",
  losses: 0,
  record: vi.fn(),
}));

const backendMocks = vi.hoisted(() => ({
  webglCount: 0,
  cpuCount: 0,
  cpuDraws: 0,
  lastWebglTier: undefined as string | undefined,
  fireContextLostOnDispose: true,
  allowWebglContext: true,
  ready: true,
  draw: vi.fn(),
  setTier: vi.fn(),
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
      recordFrame: () => fuseMocks.record() ?? cur,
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
      canDraw: () => backendMocks.ready,
      draw: backendMocks.draw,
      setTier: backendMocks.setTier,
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

function filmGuide() {
  const study = { act: 1, chapter: 2, phase: 0, progress: 0 };
  const guide = {
    advance: vi.fn(() => true),
    read: vi.fn(() => [{ ...study }]),
    presentFilm: vi.fn(),
    filmActive: vi.fn(() => true),
    project: vi.fn(),
    probe: vi.fn(),
    roam: vi.fn(),
    toggle: vi.fn(),
  } satisfies TownGuide;
  return { guide, study };
}

describe("openTown / mountStage WebGL slot eviction & recovery", () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origResizeObserver = globalThis.ResizeObserver;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;

  let rafQueue: (FrameRequestCallback & { id: number })[] = [];
  let reduced = true;

  beforeEach(() => {
    vi.clearAllMocks();
    fuseMocks.record.mockReset();
    backendMocks.ready = true;
    fuseMocks.tier = "L0";
    fuseMocks.losses = 0;
    backendMocks.webglCount = 0;
    backendMocks.cpuCount = 0;
    backendMocks.cpuDraws = 0;
    backendMocks.lastWebglTier = undefined;
    backendMocks.fireContextLostOnDispose = true;
    backendMocks.allowWebglContext = true;
    rafQueue = [];
    reduced = true;

    const winTarget = new EventTarget();
    const docTarget = new EventTarget();
    let nextId = 0;
    const scheduleRaf = (cb: FrameRequestCallback) => {
      const frame = Object.assign((now: number) => cb(now), { id: ++nextId });
      rafQueue.push(frame);
      return frame.id;
    };
    const cancelRaf = (id: number) => {
      rafQueue = rafQueue.filter((f) => f.id !== id);
    };
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: Object.assign(winTarget, {
        matchMedia: () => Object.assign(new EventTarget(), { matches: reduced }),
        requestAnimationFrame: scheduleRaf,
        cancelAnimationFrame: cancelRaf,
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
      value: cancelRaf,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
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

  it("presents all 164 film ticks under L2 backpressure and projects only the latest submitted study", () => {
    reduced = false;
    fuseMocks.tier = "L2";
    backendMocks.ready = false;
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    const { guide, study } = filmGuide();
    const stage = openTown(createStubHost(), {} as ArtSource, () => {}, guide);
    const timer = vi.spyOn(window, "setTimeout");
    try {
      for (let i = 0; i < 164; i++) {
        expect(rafQueue).toHaveLength(1);
        study.progress = i / 164;
        now.mockReturnValue((i * 1000) / 164);
        rafQueue.shift()!(performance.now());
      }
      expect(guide.advance).toHaveBeenCalledTimes(164);
      expect(guide.read).toHaveBeenCalledTimes(164);
      expect(guide.presentFilm).toHaveBeenCalledTimes(164);
      expect(guide.presentFilm).toHaveBeenLastCalledWith(study);
      expect(timer).not.toHaveBeenCalled();
      expect(backendMocks.draw).not.toHaveBeenCalled();
      expect(guide.project).not.toHaveBeenCalled();

      backendMocks.ready = true;
      study.phase++;
      study.progress = 0;
      now.mockReturnValue(1000);
      rafQueue.shift()!(performance.now());
      const latest = guide.presentFilm.mock.lastCall?.[0];
      expect(latest).toEqual(study);
      expect(guide.read).toHaveBeenCalledTimes(165);
      expect(backendMocks.draw).toHaveBeenCalledOnce();
      expect(backendMocks.draw.mock.lastCall?.[0].study).toBe(latest);
      expect(guide.project).toHaveBeenCalledOnce();
      expect(guide.project.mock.lastCall?.[2]).toBe(latest);
    } finally {
      stage.dispose();
    }
  });

  it("paces a settled world independently and immediately submits transitions and camera motion", () => {
    reduced = false;
    const { guide, study } = filmGuide();
    const stage = openTown(createStubHost(), {} as ArtSource, () => {}, guide);
    try {
      for (let i = 0; i < 164; i++) rafQueue.shift()!((i * 1000) / 164);
      expect(guide.presentFilm).toHaveBeenCalledTimes(164);
      expect(backendMocks.draw).toHaveBeenCalledTimes(24);
      expect(guide.project).toHaveBeenCalledTimes(24);

      study.phase++;
      rafQueue.shift()!(1000);
      study.chapter++;
      rafQueue.shift()!(1006);
      stage.setNight(true);
      rafQueue.shift()!(1012);
      expect(backendMocks.draw).toHaveBeenCalledTimes(27);
      expect(backendMocks.draw.mock.lastCall?.[0].night).toBe(true);
      rafQueue.shift()!(1018);
      expect(backendMocks.draw).toHaveBeenCalledTimes(27);
      guide.filmActive.mockReturnValue(false);
      rafQueue.shift()!(1024);
      rafQueue.shift()!(1030);
      expect(backendMocks.draw).toHaveBeenCalledTimes(29);
      guide.filmActive.mockReturnValue(true);
      rafQueue.shift()!(1036);
      stage.select("focus");
      rafQueue.shift()!(1042);
      rafQueue.shift()!(1048);
      expect(backendMocks.draw).toHaveBeenCalledTimes(32);
    } finally {
      stage.dispose();
    }
  });

  it("repaints a paused seek and theme immediately, suspends while hidden and retires after recovery", () => {
    reduced = false;
    const { guide, study } = filmGuide();
    const stage = openTown(createStubHost(), {} as ArtSource, () => {}, guide);
    try {
      rafQueue.shift()!(0);
      stage.pause(true);
      expect(rafQueue).toHaveLength(0);
      backendMocks.ready = false;
      study.progress = 0.7;
      stage.invalidate();
      expect(guide.presentFilm).toHaveBeenLastCalledWith(study);
      study.progress = 0.2;
      stage.setNight(true);
      expect(guide.presentFilm).toHaveBeenLastCalledWith(study);
      expect(guide.project).toHaveBeenCalledOnce();
      expect(rafQueue).toHaveLength(1);
      Object.assign(document, { hidden: true });
      document.dispatchEvent(new Event("visibilitychange"));
      expect(rafQueue).toHaveLength(0);
      guide.presentFilm.mockClear();
      stage.invalidate();
      expect(guide.presentFilm).not.toHaveBeenCalled();
      backendMocks.ready = true;
      Object.assign(document, { hidden: false });
      document.dispatchEvent(new Event("visibilitychange"));
      expect(guide.advance).toHaveBeenCalledOnce();
      expect(guide.project).toHaveBeenCalledTimes(2);
      expect(backendMocks.draw.mock.lastCall?.[0]).toMatchObject({ night: true, study });
      expect(rafQueue).toHaveLength(0);
    } finally {
      stage.dispose();
    }
  });

  it("runs a playing CPU film at native cadence and leaves no callbacks on pause", async () => {
    reduced = false;
    fuseMocks.tier = "L3";
    const { guide } = filmGuide();
    const stage = openTown(createStubHost(), {} as ArtSource, () => {}, guide);
    try {
      await vi.waitFor(() => expect(backendMocks.cpuCount).toBe(1));
      const timer = vi.spyOn(window, "setTimeout");
      const now = vi.spyOn(performance, "now");
      for (let i = 0; i < 8; i++) {
        now.mockReturnValue(i * 6);
        rafQueue.shift()!(performance.now());
      }
      expect(guide.presentFilm).toHaveBeenCalledTimes(8);
      expect(backendMocks.cpuDraws).toBe(2);
      stage.pause(true);
      expect(rafQueue).toHaveLength(0);
      expect(timer).not.toHaveBeenCalled();
    } finally {
      stage.dispose();
    }
  });

  it("draws the final pose immediately, then paces the ambient preview until hidden or paused", () => {
    reduced = false;
    const { guide, study } = filmGuide();
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    const stage = openTown(createStubHost(), {} as ArtSource, () => {}, guide);
    try {
      const timer = vi.spyOn(window, "setTimeout");
      const cancel = vi.spyOn(window, "clearTimeout");
      rafQueue.shift()!(0);
      guide.advance.mockReturnValue(false);
      study.progress = 1;
      now.mockReturnValue(6);
      rafQueue.shift()!(6);
      expect(backendMocks.draw).toHaveBeenCalledTimes(2);
      expect(backendMocks.draw.mock.lastCall?.[0].study).toEqual(study);
      expect(rafQueue).toHaveLength(0);
      expect(timer).toHaveBeenCalledWith(expect.any(Function), 41);
      Object.assign(document, { hidden: true });
      document.dispatchEvent(new Event("visibilitychange"));
      expect(cancel).toHaveBeenCalledWith(Number(timer.mock.results[0]!.value));
      Object.assign(document, { hidden: false });
      document.dispatchEvent(new Event("visibilitychange"));
      now.mockReturnValue(100);
      rafQueue.shift()!(100);
      expect(timer).toHaveBeenCalledTimes(2);
      stage.pause(true);
      expect(cancel).toHaveBeenCalledWith(Number(timer.mock.results[1]!.value));
      expect(rafQueue).toHaveLength(0);
    } finally {
      stage.dispose();
    }
  });

  it("forwards a change to fitBottom alone and sleeps after reduced-motion previews", () => {
    fuseMocks.tier = "L2";
    const { guide } = filmGuide();
    guide.advance.mockReturnValue(false);
    const stage = openTown(createStubHost(), {} as ArtSource, () => {}, guide);
    try {
      const timer = vi.spyOn(window, "setTimeout");
      const { x, y, w, h, z } = stage.getView();
      stage.frameEnclave({ center: { x: x + w / (2 * z), y: y + h / (2 * z) }, spanZ: 22 });
      stage.setSafeInsets({ bottom: 430, fitBottom: 112 });
      rafQueue.shift()!(0);
      const compact = stage.getView();
      expect(rafQueue).toHaveLength(0);
      stage.setSafeInsets({ bottom: 430 });
      rafQueue.shift()!(6);
      expect(stage.getView().z).toBeLessThan(compact.z);
      expect(rafQueue).toHaveLength(0);
      expect(timer).not.toHaveBeenCalled();
    } finally {
      stage.dispose();
    }
  });

  it("advances at every tick under backpressure and submits only the latest L0 view", () => {
    const host = createStubHost();
    const advance = vi.fn(() => true);
    const guide = { advance, read: () => [], project: vi.fn(), probe: vi.fn() } as unknown as TownGuide;
    const stage = openTown(host, {} as ArtSource, () => {}, guide);
    try {
      fuseMocks.record.mockReturnValue("L2");
      for (let i = 0; i < 64; i++) rafQueue.shift()!(i * 24.39);
      expect(host.dataset.tier).toBe("L0");
      expect(backendMocks.draw).toHaveBeenCalledTimes(64);
      backendMocks.ready = false;
      stage.select("focus");
      for (let i = 64; i < 69; i++) rafQueue.shift()!(i * 24.39);
      expect(advance).toHaveBeenCalledTimes(69);
      expect(backendMocks.draw).toHaveBeenCalledTimes(64);
      backendMocks.ready = true;
      rafQueue.shift()!(69 * 24.39);
      expect(backendMocks.draw).toHaveBeenCalledTimes(65);
      expect(backendMocks.draw.mock.lastCall?.[0]).toMatchObject({ focus: true, lightweight: false });
    } finally {
      stage.dispose();
    }
  });

  it("retries a paused theme change and sleeps after the last successful draw", () => {
    const stage = openTown(createStubHost(), {} as ArtSource, () => {});
    try {
      rafQueue.shift()!(0);
      stage.pause(true);
      backendMocks.ready = false;
      stage.setNight(true);
      rafQueue.shift()!(10);
      expect(backendMocks.draw).toHaveBeenCalledOnce();
      backendMocks.ready = true;
      rafQueue.shift()!(20);
      expect(backendMocks.draw).toHaveBeenCalledTimes(2);
      expect(backendMocks.draw.mock.lastCall?.[0].night).toBe(true);
      expect(rafQueue).toHaveLength(0);
    } finally {
      stage.dispose();
    }
  });

  it("applies a pending L1 fuse before the next submission without a double draw", () => {
    fuseMocks.tier = "L1";
    fuseMocks.record.mockReturnValue("L2");
    const host = createStubHost();
    const stage = openTown(host, {} as ArtSource, () => {});
    try {
      for (let i = 0; i < 4; i++) {
        stage.invalidate();
        rafQueue.shift()!(i * 35);
      }
      expect(backendMocks.draw).toHaveBeenCalledTimes(4);
      expect(backendMocks.setTier).not.toHaveBeenCalled();
      rafQueue.shift()!(140);
      expect(backendMocks.draw).toHaveBeenCalledTimes(5);
      expect(backendMocks.setTier).toHaveBeenCalledWith("L2");
      expect(host.dataset.tier).toBe("L2");
    } finally {
      stage.dispose();
    }
  });

  it("does not keep the reduced-motion CPU fallback awake for a pending GPU tier change", async () => {
    fuseMocks.tier = "L1";
    fuseMocks.record.mockReturnValue("L2");
    const host = createStubHost();
    const stage = openTown(host, {} as ArtSource, () => {});
    try {
      for (let i = 0; i < 4; i++) {
        stage.invalidate();
        rafQueue.shift()!(i * 35);
      }
      expect(fuseMocks.record).toHaveBeenCalledOnce();
      (host.children[0] as unknown as EventTarget).dispatchEvent(new Event("webglcontextlost"));
      await vi.waitFor(() => expect(backendMocks.cpuCount).toBe(1));
      const timer = vi.spyOn(window, "setTimeout");
      rafQueue.pop()!(performance.now());
      expect(backendMocks.cpuDraws).toBe(1);
      expect(timer).not.toHaveBeenCalled();
    } finally {
      stage.dispose();
      vi.restoreAllMocks();
    }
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
