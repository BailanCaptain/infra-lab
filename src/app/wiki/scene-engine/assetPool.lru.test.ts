import * as T from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveDracoDecoderPaths } from "../../three/gltfLoader";
import {
  configureGlbPrototypeCacheForTest,
  createContactShadowPlate,
  getGlbPrototypeCacheStats,
  loadCachedGlbPrototype,
  loadOwnedGlbScene,
} from "./assetPool";
import { disposeThreeTree } from "./rendererLifecycle";

function createTestPrototype(
  label: string,
  extraFloats = 36,
): {
  group: T.Group;
  geo: T.BufferGeometry;
  mat: T.MeshStandardMaterial;
  tex: T.Texture;
} {
  const group = new T.Group();
  group.name = label;
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(new Float32Array(extraFloats), 3));
  const tex = new T.Texture();
  const mat = new T.MeshStandardMaterial({ name: `${label}-mat`, map: tex });
  const mesh = new T.Mesh(geo, mat);
  mesh.name = `${label}-mesh`;
  group.add(mesh);
  return { group, geo, mat, tex };
}

describe("assetPool glbPrototypeCache bounded LRU & refcount protection", () => {
  afterEach(() => {
    configureGlbPrototypeCacheForTest({ reset: true });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("evicts least-recently-used unreferenced prototypes once maxEntries is exceeded and disposes their GPU resources", async () => {
    const records = new Map<string, ReturnType<typeof createTestPrototype>>();
    configureGlbPrototypeCacheForTest({
      reset: true,
      maxEntries: 2,
      fetcher: async (url) => {
        const rec = createTestPrototype(url);
        records.set(url, rec);
        return rec.group;
      },
    });

    await loadCachedGlbPrototype("a.glb");
    await loadCachedGlbPrototype("b.glb");
    // Touch a.glb so b.glb becomes the oldest entry.
    await loadCachedGlbPrototype("a.glb");
    const spyBGeo = vi.spyOn(records.get("b.glb")!.geo, "dispose");
    const spyBMat = vi.spyOn(records.get("b.glb")!.mat, "dispose");
    const spyBTex = vi.spyOn(records.get("b.glb")!.tex, "dispose");

    await loadCachedGlbPrototype("c.glb");

    const stats = getGlbPrototypeCacheStats();
    expect(stats.entries).toBe(2);
    expect(stats.urls).toEqual(["a.glb", "c.glb"]);
    expect(spyBGeo).toHaveBeenCalledTimes(1);
    expect(spyBMat).toHaveBeenCalledTimes(1);
    expect(spyBTex).toHaveBeenCalledTimes(1);
  });

  it("never evicts prototypes leased by mounted scenes until disposeThreeTree releases the lease", async () => {
    const records = new Map<string, ReturnType<typeof createTestPrototype>>();
    configureGlbPrototypeCacheForTest({
      reset: true,
      maxEntries: 2,
      fetcher: async (url) => {
        const rec = createTestPrototype(url);
        records.set(url, rec);
        return rec.group;
      },
    });

    const ownedA = await loadOwnedGlbScene("a.glb");
    const ownedB = await loadOwnedGlbScene("b.glb");
    expect(ownedA).not.toBeNull();
    expect(ownedB).not.toBeNull();

    const spyAGeo = vi.spyOn(records.get("a.glb")!.geo, "dispose");
    const spyATex = vi.spyOn(records.get("a.glb")!.tex, "dispose");

    // Loading c.glb exceeds maxEntries=2, but both a.glb and b.glb are mounted (refCount > 0), so neither is evicted yet.
    const ownedC = await loadOwnedGlbScene("c.glb");
    expect(ownedC).not.toBeNull();
    expect(getGlbPrototypeCacheStats().entries).toBe(3);
    expect(getGlbPrototypeCacheStats().activeRefs).toBe(3);
    expect(spyAGeo).not.toHaveBeenCalled();
    expect(spyATex).not.toHaveBeenCalled();

    // Disposing ownedA via disposeThreeTree automatically releases the lease and triggers LRU eviction of a.glb.
    disposeThreeTree(ownedA!);
    expect(spyAGeo).toHaveBeenCalledTimes(1);
    expect(spyATex).toHaveBeenCalledTimes(1);
    const afterRelease = getGlbPrototypeCacheStats();
    expect(afterRelease.entries).toBe(2);
    expect(afterRelease.activeRefs).toBe(2);
    expect(afterRelease.urls).toEqual(["b.glb", "c.glb"]);

    disposeThreeTree(ownedB!);
    disposeThreeTree(ownedC!);
    expect(getGlbPrototypeCacheStats().activeRefs).toBe(0);
  });

  it("releases leases immediately when loadOwnedGlbScene is aborted mid-flight", async () => {
    let resolveFetch!: (g: T.Group) => void;
    configureGlbPrototypeCacheForTest({
      reset: true,
      maxEntries: 1,
      fetcher: () =>
        new Promise<T.Group>((resolve) => {
          resolveFetch = resolve;
        }),
    });

    const ac = new AbortController();
    const pending = loadOwnedGlbScene("slow.glb", ac.signal);
    expect(getGlbPrototypeCacheStats().activeRefs).toBe(1);
    ac.abort();
    resolveFetch(createTestPrototype("slow.glb").group);
    const result = await pending;
    expect(result).toBeNull();
    expect(getGlbPrototypeCacheStats().activeRefs).toBe(0);
  });

  it("never disposes globally cached contact shadow textures during prototype eviction", async () => {
    const fakeCtx = {
      createRadialGradient: () => ({ addColorStop() {} }),
      fillStyle: "",
      fillRect() {},
    };
    vi.stubGlobal("document", {
      createElement: () => ({ width: 0, height: 0, getContext: () => fakeCtx }),
    });
    const shadowPlate = createContactShadowPlate(6, 4, "porcelain");
    const protectedTex = shadowPlate.mesh.material.map!;
    const spyProtected = vi.spyOn(protectedTex, "dispose");

    configureGlbPrototypeCacheForTest({
      reset: true,
      maxEntries: 1,
      fetcher: async (url) => {
        const g = new T.Group();
        const m = new T.Mesh(
          new T.BoxGeometry(1, 1, 1),
          new T.MeshBasicMaterial({ map: url === "one.glb" ? protectedTex : null }),
        );
        g.add(m);
        return g;
      },
    });

    await loadCachedGlbPrototype("one.glb");
    await loadCachedGlbPrototype("two.glb");

    expect(getGlbPrototypeCacheStats().urls).toEqual(["two.glb"]);
    expect(spyProtected).not.toHaveBeenCalled();
    shadowPlate.dispose();
  });

  it("resolves BASE_URL-safe WASM-only Draco decoder paths without referencing asm.js fallback", () => {
    expect(resolveDracoDecoderPaths("./")).toEqual({
      js: "./draco/draco_wasm_wrapper.js",
      wasm: "./draco/draco_decoder.wasm",
    });
    expect(resolveDracoDecoderPaths("/infra-lab")).toEqual({
      js: "/infra-lab/draco/draco_wasm_wrapper.js",
      wasm: "/infra-lab/draco/draco_decoder.wasm",
    });
    expect(resolveDracoDecoderPaths("/")).toEqual({
      js: "/draco/draco_wasm_wrapper.js",
      wasm: "/draco/draco_decoder.wasm",
    });
  });

  it("clears failed DRACOLoader decoderPending promise so subsequent retries re-fetch draco_decoder.wasm", async () => {
    const { createConfiguredGLTFLoader, resetSharedDracoLoaderForTest } = await import(
      "../../three/gltfLoader"
    );
    resetSharedDracoLoaderForTest();
    try {
      const handle = createConfiguredGLTFLoader({ baseUrl: "/test-base/" });
      const draco = (
        handle.loader as unknown as {
          dracoLoader: {
            _loadLibrary: () => Promise<unknown>;
            _initDecoder: () => Promise<void>;
            decoderPending: unknown;
          };
        }
      ).dracoLoader;
      let loadLibAttempts = 0;
      draco._loadLibrary = async () => {
        loadLibAttempts += 1;
        if (loadLibAttempts <= 2) {
          throw new Error("transient WASM network abort");
        }
        return new ArrayBuffer(8);
      };
      const prevBlob = globalThis.URL.createObjectURL;
      globalThis.URL.createObjectURL = () => "blob:test-draco";
      try {
        await expect(draco._initDecoder()).rejects.toThrow("transient WASM network abort");
        expect(draco.decoderPending).toBeNull();
        await expect(draco._initDecoder()).resolves.toBeUndefined();
        expect(loadLibAttempts).toBe(4);
      } finally {
        globalThis.URL.createObjectURL = prevBlob;
      }
      handle.release();
    } finally {
      resetSharedDracoLoaderForTest();
    }
  });
});
