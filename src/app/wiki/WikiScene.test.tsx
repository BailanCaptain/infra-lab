import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as T from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acquireCanvasSlot,
  cancelCanvasSlotReservation,
  getActiveCanvasSlotCount,
  getReleasingCanvasSlotCount,
  getReservedCanvasSlotCount,
  MAX_ACTIVE_CANVAS_SLOTS,
  releaseCanvasSlot,
  reserveCanvasSlot,
} from "./scene-engine/canvasSlotPool";

const mockHardwareDispose = vi.fn();
const mockCreateManagedRenderer = vi.fn();

vi.mock("./scene-parallel-hardware", () => ({
  parallelHardware: vi.fn(async () => ({
    group: new T.Group(),
    boards: 1,
    chips: [{ position: new T.Vector3(0, 1, 0), material: new T.MeshStandardMaterial() }],
    points: [new T.Vector3(0, 0, 0)],
    hostPoint: new T.Vector3(0, 0, 0),
    payloads: [],
    updateTheme: vi.fn(),
    dispose: mockHardwareDispose,
  })),
}));

vi.mock("./scene-engine/rendererLifecycle", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./scene-engine/rendererLifecycle")>();
  return {
    ...actual,
    createManagedSceneRenderer: (...args: unknown[]) => mockCreateManagedRenderer(...args),
  };
});

function makeSlotHost(isConnected = true) {
  const canvas = { width: 64, height: 64 };
  return {
    isConnected,
    querySelector(sel: string) {
      return sel === "canvas" ? canvas : null;
    },
    prepend() {},
  } as unknown as HTMLElement;
}

describe("WikiScene, inferenceSceneKit & canvasSlotPool lifecycle invariants", () => {
  afterEach(() => {
    mockHardwareDispose.mockReset();
    mockCreateManagedRenderer.mockReset();
    for (const id of ["p-1", "p-2", "p-3", "p-4", "p-5", "p-6", "race-slot"]) {
      cancelCanvasSlotReservation(id);
      releaseCanvasSlot(id, false);
    }
  });

  it("WZ1 P2-09: inferenceSceneKit disposes parallelHardware GLB lease & theme observer if WebGLRenderer creation throws", async () => {
    const { inferenceSceneKit } = await import("./inference-scene-kit");
    mockCreateManagedRenderer.mockImplementationOnce(() => {
      throw new Error("WebGL2 context creation blocked");
    });

    const fakeHost = {
      style: {
        getPropertyValue: () => "",
        setProperty: vi.fn(),
        removeProperty: vi.fn(),
      },
    } as unknown as HTMLDivElement;

    await expect(inferenceSceneKit(fakeHost, 0, new AbortController().signal)).rejects.toThrow(
      "WebGL2 context creation blocked",
    );
    expect(mockHardwareDispose).toHaveBeenCalledTimes(1);
  });

  it("WZ4 P3-08: canvasSlotPool enforces MAX_ACTIVE_CANVAS_SLOTS even when all 4 active slots are pinned", () => {
    const evicted: string[] = [];
    for (const id of ["p-1", "p-2", "p-3", "p-4"]) {
      acquireCanvasSlot({
        id,
        host: makeSlotHost(true),
        pinned: true,
        evict: () => evicted.push(id),
      });
    }
    expect(getActiveCanvasSlotCount()).toBe(MAX_ACTIVE_CANVAS_SLOTS);

    // Reserving a 5th slot when all 4 are pinned must evict the oldest pinned fallback ("p-1")
    reserveCanvasSlot("p-5");
    expect(evicted).toEqual(["p-1"]);
    expect(getActiveCanvasSlotCount() + getReservedCanvasSlotCount() + getReleasingCanvasSlotCount()).toBe(
      MAX_ACTIVE_CANVAS_SLOTS,
    );

    acquireCanvasSlot({
      id: "p-5",
      host: makeSlotHost(true),
      pinned: true,
      evict: () => evicted.push("p-5"),
    });
    expect(getActiveCanvasSlotCount()).toBe(MAX_ACTIVE_CANVAS_SLOTS);

    // Acquiring a 6th slot directly also keeps active slots capped at MAX_ACTIVE_CANVAS_SLOTS ("p-2" evicted)
    acquireCanvasSlot({
      id: "p-6",
      host: makeSlotHost(true),
      pinned: true,
      evict: () => evicted.push("p-6"),
    });
    expect(evicted).toEqual(["p-1", "p-2"]);
    expect(getActiveCanvasSlotCount()).toBe(MAX_ACTIVE_CANVAS_SLOTS);
  });

  it("WZ4 P3-08: canvasSlotPool still protects pinned slots when at least one unpinned victim exists", () => {
    const evicted: string[] = [];
    acquireCanvasSlot({
      id: "p-1",
      host: makeSlotHost(true),
      pinned: true,
      evict: () => evicted.push("p-1"),
    });
    acquireCanvasSlot({
      id: "p-2",
      host: makeSlotHost(true),
      pinned: false,
      evict: () => evicted.push("p-2"),
    });
    acquireCanvasSlot({
      id: "p-3",
      host: makeSlotHost(true),
      pinned: true,
      evict: () => evicted.push("p-3"),
    });
    acquireCanvasSlot({
      id: "p-4",
      host: makeSlotHost(true),
      pinned: true,
      evict: () => evicted.push("p-4"),
    });

    acquireCanvasSlot({
      id: "p-5",
      host: makeSlotHost(true),
      pinned: false,
      evict: () => evicted.push("p-5"),
    });
    expect(evicted).toEqual(["p-2"]);
    expect(getActiveCanvasSlotCount()).toBe(MAX_ACTIVE_CANVAS_SLOTS);
  });

  it("WZ1 P3-04 & P2-03: WikiScene uses useLayoutEffect for teardown and guards cancelCanvasSlotReservation behind mountAbort === controller", () => {
    const wikiSceneSource = readFileSync(resolve(import.meta.dirname, "WikiScene.tsx"), "utf8");

    // 1. 3D mount/teardown uses synchronous useLayoutEffect so OrbitControls unbinds before React 19 DOM detachment
    expect(wikiSceneSource).toMatch(/useLayoutEffect\(\(\)\s*=>\s*\{\s*if\s*\(is2D\)/);
    // 2. Pending async snapshot release is finalized synchronously on unmount teardown
    expect(wikiSceneSource).toMatch(
      /if\s*\(releasePool\s*&&\s*!preserveSnapshot\)\s*\{\s*releaseCanvasSlot\(slotId,\s*false\);/,
    );

    // 3. Every cancelCanvasSlotReservation inside mount().then/.catch checks `mountAbort === controller`
    const mountSettlementSlice = wikiSceneSource.slice(
      wikiSceneSource.indexOf("void mount()"),
      wikiSceneSource.indexOf("wakeMountRef.current = startMount;"),
    );
    const rawCancels = mountSettlementSlice.match(/cancelCanvasSlotReservation\(slotId\)/g) ?? [];
    const guardedCancels =
      mountSettlementSlice.match(
        /if\s*\(mountAbort\s*===\s*controller\)\s*\{\s*cancelCanvasSlotReservation\(slotId\)/g,
      ) ?? [];
    expect(rawCancels.length).toBe(3);
    expect(guardedCancels.length).toBe(3);
  });
});
