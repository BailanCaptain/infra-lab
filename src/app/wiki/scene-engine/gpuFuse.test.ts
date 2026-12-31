import { afterEach, expect, it, vi } from "vitest";

const key = "infra-lab-gpu-tier";
const legacy = "infer-lab-gpu-tier";

async function setup(name: string, caveat = false) {
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, value: string) => storage.set(k, value),
      removeItem: (k: string) => storage.delete(k),
    },
  });
  const loseContext = vi.fn();
  const gl = {
    getExtension: (id: string) =>
      id === "WEBGL_lose_context" ? { loseContext } : { UNMASKED_RENDERER_WEBGL: 1 },
    getParameter: () => name,
  };
  const getContext = vi.fn((_kind: string, attrs?: WebGLContextAttributes) =>
    attrs?.failIfMajorPerformanceCaveat && caveat ? null : gl,
  );
  vi.stubGlobal("document", { createElement: () => ({ getContext }) });
  return { storage, getContext, loseContext, ...(await import("./gpuFuse")) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each([key, legacy])("rechecks stale %s L2 with a caveat-free hardware WebGL2 context", async (k) => {
  const { storage, getContext, loseContext, probeGpuTier } = await setup(
    "ANGLE (Intel, UHD Graphics 770, D3D11)",
  );
  storage.set(k, "L2");
  expect(probeGpuTier()).toBe("L0");
  expect(storage.get(k)).not.toBe("L2");
  expect(probeGpuTier()).toBe("L0");
  expect(getContext).toHaveBeenCalledWith("webgl2", { failIfMajorPerformanceCaveat: true });
  expect(loseContext).toHaveBeenCalledOnce();
});

it.each([
  ["SwiftShader", false],
  ["llvmpipe", false],
  ["ANGLE (Intel)", true],
] as const)(
  "retains software or major caveat L2 for %s without re-probing WebGL on repeat calls",
  async (name, caveat) => {
    const { storage, getContext, probeGpuTier } = await setup(name, caveat);
    expect(probeGpuTier()).toBe("L2");
    expect(storage.get(key)).toBe("L2");
    const callsAfterFirst = getContext.mock.calls.length;
    expect(probeGpuTier()).toBe("L2");
    expect(probeGpuTier()).toBe("L2");
    expect(getContext.mock.calls.length).toBe(callsAfterFirst);
  },
);

it("keeps slow-frame fusion local but persists two real context losses", async () => {
  const { storage, probeGpuTier, createFrameFuse } = await setup("ANGLE (Intel)");
  const fuse = createFrameFuse(probeGpuTier());
  for (let i = 0; i < 24; i++) fuse.recordFrame(24.39);
  expect(fuse.getTier()).toBe("L2");
  expect(storage.get(key)).not.toBe("L2");
  expect(probeGpuTier()).toBe("L0");
  expect(fuse.recordContextLoss()).toBe("L2");
  expect(fuse.recordContextLoss()).toBe("L3");
  expect(storage.get(key)).toBe("L3");
  expect(probeGpuTier()).toBe("L3");
});
