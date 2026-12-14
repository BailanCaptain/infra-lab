import { afterEach, describe, expect, it } from "vitest";
import { getCatalogModel } from "../modelspec/catalog";
import { modelslimLoader, weightCatalog } from "../modelspec/modelslim";
import { corpus, corpusLoader, EMPTY_CORPUS, getCorpusOrEmpty } from "../pareto/a3/corpus";
import { modelEvidence, studyEvidence } from "../pareto/a3/evidence";
import { forwardTraces, forwardWindowsLoader } from "../pareto/a3/forwardWindows";
import { kernelSources, kernelsLoader } from "../pareto/a3/kernels";
import { pairedQuota, planCapacity, example as planningExample } from "../pareto/a3/planning";
import {
  createSimJsonLoader,
  resolvePublicAssetUrl,
  SimDataLoadError,
  setGlobalSimJsonLoaderOptionsForTest,
} from "./simJsonLoader";

class MemoryCache {
  readonly store = new Map<string, Response>();
  async match(req: RequestInfo | URL): Promise<Response | undefined> {
    const key = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
    return this.store.get(key)?.clone();
  }
  async put(req: RequestInfo | URL, res: Response): Promise<void> {
    const key = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
    this.store.set(key, res.clone());
  }
  async keys(): Promise<readonly Request[]> {
    return [...this.store.keys()].map((url) => ({ url }) as Request);
  }
  async delete(req: RequestInfo | URL): Promise<boolean> {
    const key = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
    return this.store.delete(key);
  }
}

function makeCacheStorage() {
  const caches = new Map<string, MemoryCache>();
  const storage = {
    async open(name: string): Promise<Cache> {
      let c = caches.get(name);
      if (!c) {
        c = new MemoryCache();
        caches.set(name, c);
      }
      return c as unknown as Cache;
    },
  } as unknown as CacheStorage;
  return { storage, caches };
}

afterEach(() => {
  setGlobalSimJsonLoaderOptionsForTest(null);
  kernelsLoader.resetForTest();
  corpusLoader.resetForTest();
  modelslimLoader.resetForTest();
  forwardWindowsLoader.resetForTest();
});

describe("SimJsonLoader", () => {
  it("coalesces concurrent ensureLoaded calls into a single fetch (singleflight)", async () => {
    let fetchCount = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const fetchImpl: typeof fetch = async () => {
      fetchCount++;
      await gate;
      return new Response(JSON.stringify({ ok: 42 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };
    const loader = createSimJsonLoader(
      "headers",
      new URL("https://example.test/infra-lab/assets/headers-abc12345.json"),
      (raw) => raw as { ok: number },
    );

    const calls = Array.from({ length: 5 }, () =>
      loader.ensureLoaded({ fetchImpl, cacheStorage: null, disableNodeFsFallback: true }),
    );
    expect(loader.isLoading()).toBe(true);
    release();
    const results = await Promise.all(calls);
    expect(fetchCount).toBe(1);
    expect(loader.isLoaded()).toBe(true);
    expect(loader.isLoading()).toBe(false);
    for (const item of results) expect(item).toBe(results[0]);
    expect(results[0]!.ok).toBe(42);
  });

  it("reads from CacheStorage on hit and prunes stale hashed revisions of the same dataset", async () => {
    const { storage, caches } = makeCacheStorage();
    const cache = (await storage.open("infra-lab-sim-json-v1")) as unknown as MemoryCache;
    await cache.put(
      "https://example.test/infra-lab/assets/headers-old11111.json",
      new Response(JSON.stringify({ v: 1 })),
    );
    await cache.put(
      "https://example.test/infra-lab/assets/modelslim-keep2222.json",
      new Response(JSON.stringify([])),
    );

    let fetchCount = 0;
    const fetchImpl: typeof fetch = async () => {
      fetchCount++;
      return new Response(JSON.stringify({ v: 2 }), { status: 200 });
    };
    const loader = createSimJsonLoader(
      "headers",
      new URL("https://example.test/infra-lab/assets/headers-new33333.json"),
      (raw) => raw as { v: number },
    );

    const first = await loader.ensureLoaded({
      fetchImpl,
      cacheStorage: storage,
      disableNodeFsFallback: true,
    });
    expect(first).toEqual({ v: 2 });
    expect(fetchCount).toBe(1);
    // Allow background cache.put + pruneStaleRevisions microtasks to settle.
    await new Promise((r) => setTimeout(r, 10));
    const stored = caches.get("infra-lab-sim-json-v1")!;
    expect(stored.store.has("https://example.test/infra-lab/assets/headers-new33333.json")).toBe(true);
    expect(stored.store.has("https://example.test/infra-lab/assets/headers-old11111.json")).toBe(false);
    expect(stored.store.has("https://example.test/infra-lab/assets/modelslim-keep2222.json")).toBe(true);

    // Cold memory restart hits CacheStorage with 0 network fetches.
    loader.resetForTest();
    const second = await loader.ensureLoaded({
      fetchImpl,
      cacheStorage: storage,
      disableNodeFsFallback: true,
    });
    expect(second).toEqual({ v: 2 });
    expect(fetchCount).toBe(1);
  });

  it("retries transient 503 responses, fails fast on 404 or invalid schema, and allows manual retry after failure", async () => {
    const { storage, caches } = makeCacheStorage();
    let attempts = 0;
    const flakyFetch: typeof fetch = async () => {
      attempts++;
      if (attempts < 3) return new Response("unavailable", { status: 503 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    const loader = createSimJsonLoader(
      "headers",
      new URL("https://example.test/assets/headers-retry01.json"),
      (raw) => {
        const obj = raw as { ok?: unknown };
        if (obj?.ok !== true) throw Error("bad schema");
        return { ok: true as const };
      },
    );
    await expect(
      loader.ensureLoaded({
        fetchImpl: flakyFetch,
        cacheStorage: null,
        disableNodeFsFallback: true,
        maxRetries: 2,
      }),
    ).resolves.toEqual({ ok: true });
    expect(attempts).toBe(3);

    // 404 fails fast on 1st attempt without retrying.
    loader.resetForTest();
    let notFoundAttempts = 0;
    const notFoundFetch: typeof fetch = async () => {
      notFoundAttempts++;
      return new Response("missing", { status: 404 });
    };
    await expect(
      loader.ensureLoaded({
        fetchImpl: notFoundFetch,
        cacheStorage: storage,
        disableNodeFsFallback: true,
        maxRetries: 2,
      }),
    ).rejects.toThrow(SimDataLoadError);
    expect(notFoundAttempts).toBe(1);
    expect(loader.getError()).toBeInstanceOf(SimDataLoadError);
    expect(loader.isLoading()).toBe(false);

    // Schema validation error never poisons CacheStorage.
    let badSchemaAttempts = 0;
    const badSchemaFetch: typeof fetch = async () => {
      badSchemaAttempts++;
      return new Response(JSON.stringify({ ok: false }), { status: 200 });
    };
    await expect(
      loader.ensureLoaded({
        fetchImpl: badSchemaFetch,
        cacheStorage: storage,
        disableNodeFsFallback: true,
        maxRetries: 2,
      }),
    ).rejects.toThrow("bad schema");
    expect(badSchemaAttempts).toBe(1);
    expect(caches.get("infra-lab-sim-json-v1")?.store.size ?? 0).toBe(0);

    // After failure, inflight is cleared so retry succeeds immediately once network recovers.
    const recovered = await loader.ensureLoaded({
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      cacheStorage: null,
      disableNodeFsFallback: true,
    });
    expect(recovered).toEqual({ ok: true });
    expect(loader.getError()).toBeNull();
  });

  it("resolves GitHub Pages subpath assets consistently regardless of worker /assets/ location", () => {
    const resolved = resolvePublicAssetUrl("data/kernels.json", "https://bailancaptain.github.io/infra-lab");
    expect(resolved.href).toBe("https://bailancaptain.github.io/infra-lab/data/kernels.json");
  });

  it("keeps sim evidence & planning pure and non-throwing when browser datasets are unhydrated/offline", () => {
    const m = getCatalogModel("qwen3-8b")!;

    setGlobalSimJsonLoaderOptionsForTest({ disableNodeFsFallback: true });
    kernelsLoader.resetForTest();
    corpusLoader.resetForTest();
    modelslimLoader.resetForTest();
    forwardWindowsLoader.resetForTest();

    expect(getCorpusOrEmpty()).toBe(EMPTY_CORPUS);
    expect(studyEvidence(m)).toEqual({ studies: [], windows: [], excluded: [] });
    const proof = modelEvidence(m);
    expect(proof.a3).toEqual({ points: 0, series: 0, related: 0 });
    const cap = planCapacity(planningExample);
    expect(cap).not.toBeNull();
    expect(cap!.rows).toEqual([]);
    expect(pairedQuota(planningExample, 4)).toBeNull();
  });

  it("exposes plain JS bindings compatible with structuredClone and Array.isArray", () => {
    expect(Array.isArray(weightCatalog)).toBe(true);
    expect(Array.isArray(forwardTraces)).toBe(true);
    expect(Array.isArray(kernelSources)).toBe(true);
    expect(structuredClone(corpus).series.length).toBeGreaterThan(0);
    expect(structuredClone(weightCatalog).length).toBeGreaterThan(0);
    expect(structuredClone(forwardTraces).length).toBeGreaterThan(0);
    expect(structuredClone(kernelSources).length).toBeGreaterThan(0);
  });

  it("bypasses persistent CacheStorage for unversioned dev URLs so updated datasets are never stale across reloads", async () => {
    const { storage, caches } = makeCacheStorage();
    let devVersion = 1;
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ v: devVersion++ }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });

    const devLoader = createSimJsonLoader(
      "modelslim",
      new URL("http://localhost:5173/src/sim/modelspec/presets/modelslim.json"),
      (raw) => raw as { v: number },
    );

    const first = await devLoader.ensureLoaded({
      fetchImpl,
      cacheStorage: storage,
      disableNodeFsFallback: true,
    });
    expect(first).toEqual({ v: 1 });
    expect(caches.size).toBe(0);

    // Simulating a page reload in dev: reset memory state -> must fetch fresh v: 2 rather than stale CacheStorage!
    devLoader.resetForTest();
    const second = await devLoader.ensureLoaded({
      fetchImpl,
      cacheStorage: storage,
      disableNodeFsFallback: true,
    });
    expect(second).toEqual({ v: 2 });
    expect(caches.size).toBe(0);
  });
});
