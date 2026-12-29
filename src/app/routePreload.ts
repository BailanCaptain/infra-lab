/**
 * Zero-Three, zero-wiki-snapshot route & binary asset prewarmer.
 * - Called at the top of `src/main.tsx` before React mounts to collapse multi-hop hash-route waterfalls.
 * - Also used by `SiteNav.tsx` (65ms debounced hover/focus) and `HomePage.tsx` (article prefetch).
 * - Never allocates WebGL contexts and honors `navigator.connection.saveData`.
 */
import { resolveKnownWikiRouteId } from "../content/wiki/reader-bootstrap";
import { resolveModelEdition } from "./model/experienceFrameLite";

const modulePreloadCache = new Map<string, Promise<unknown>>();
const gltfBufferCache = new Map<string, Promise<ArrayBuffer>>();
const jsonPreloadCache = new Map<string, Promise<unknown>>();
const MAX_CACHED_GLTF_BUFFERS = 4;
const MAX_CACHED_JSON_ASSETS = 8;

function resolveBaseUrl(baseUrl?: string): string {
  if (typeof baseUrl === "string" && baseUrl.length > 0) {
    return baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  }
  const envBase = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL;
  const raw = typeof envBase === "string" && envBase.length > 0 ? envBase : "./";
  return raw.endsWith("/") ? raw : `${raw}/`;
}

function normalizeUrlKey(url: string): string {
  if (typeof window !== "undefined" && typeof URL === "function") {
    try {
      return new URL(url, window.location.href).href;
    } catch {
      return url;
    }
  }
  return url;
}

export function isSaveDataEnabled(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return Boolean(conn?.saveData);
}

function prewarmOnce<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const existing = modulePreloadCache.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const task = loader().catch((error: unknown) => {
    if (modulePreloadCache.get(key) === task) {
      modulePreloadCache.delete(key);
    }
    throw error;
  });
  modulePreloadCache.set(key, task);
  return task;
}

/**
 * Single-fetch `ArrayBuffer` handoff for `.glb` assets.
 * Deduplicates concurrent requests across route bootstrap and Three.js `gltfLoader.ts`,
 * evicts on failure so retries always work, and honors per-caller `AbortSignal` without aborting siblings.
 */
export function preloadGltfBuffer(
  url: string,
  opts?: { readonly signal?: AbortSignal },
): Promise<ArrayBuffer> {
  if (opts?.signal?.aborted) {
    return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
  }
  const key = normalizeUrlKey(url);
  let shared = gltfBufferCache.get(key);
  if (!shared) {
    if (typeof fetch !== "function") {
      return Promise.reject(new Error("fetch is unavailable"));
    }
    shared = fetch(url, { credentials: "same-origin" })
      .then((res) => {
        if (!res.ok) {
          throw new Error(`GLTF asset fetch failed (${res.status}): ${url}`);
        }
        return res.arrayBuffer();
      })
      .catch((error: unknown) => {
        if (gltfBufferCache.get(key) === shared) {
          gltfBufferCache.delete(key);
        }
        throw error;
      });
    while (gltfBufferCache.size >= MAX_CACHED_GLTF_BUFFERS) {
      const oldest = gltfBufferCache.keys().next().value;
      if (oldest === undefined) break;
      gltfBufferCache.delete(oldest);
    }
    gltfBufferCache.set(key, shared);
  }
  if (!opts?.signal) return shared;
  const signal = opts.signal;
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("The operation was aborted.", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    shared.then(
      (buf) => {
        signal.removeEventListener("abort", onAbort);
        resolve(buf);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

/**
 * Consume a previously prewarmed GLTF `ArrayBuffer` promise if present, removing it from the
 * transient prewarm map once settled so raw `.glb` bytes are not retained indefinitely in RAM.
 */
export function takePreloadedGltfBuffer(
  url: string,
  opts?: { readonly signal?: AbortSignal },
): Promise<ArrayBuffer> | null {
  const key = normalizeUrlKey(url);
  if (!gltfBufferCache.has(key)) return null;
  const promise = preloadGltfBuffer(url, opts);
  const shared = gltfBufferCache.get(key);
  if (shared) {
    const cleanup = () => {
      if (gltfBufferCache.get(key) === shared) {
        gltfBufferCache.delete(key);
      }
    };
    // Use two-arg `.then(cleanup, cleanup)` rather than `.finally(cleanup)` so rejected fetches
    // never spawn a second unhandled rejection promise while callers still observe the rejection.
    void shared.then(cleanup, cleanup);
  }
  return promise;
}

/** Single-fetch JSON asset prewarmer with error eviction (used for glm-flow official-config.json & chain.json). */
export function preloadJsonAsset(url: string): Promise<unknown> {
  if (typeof fetch !== "function") {
    return Promise.reject(new Error("fetch is unavailable"));
  }
  const key = normalizeUrlKey(url);
  let shared = jsonPreloadCache.get(key);
  if (!shared) {
    shared = fetch(url, { credentials: "same-origin" })
      .then((res) => {
        if (!res.ok) {
          throw new Error(`JSON asset fetch failed (${res.status}): ${url}`);
        }
        return res.json();
      })
      .catch((error: unknown) => {
        if (jsonPreloadCache.get(key) === shared) {
          jsonPreloadCache.delete(key);
        }
        throw error;
      });
    while (jsonPreloadCache.size >= MAX_CACHED_JSON_ASSETS) {
      const oldest = jsonPreloadCache.keys().next().value;
      if (oldest === undefined) break;
      jsonPreloadCache.delete(oldest);
    }
    jsonPreloadCache.set(key, shared);
  }
  return shared;
}

export function preloadGlmOfficialConfig(baseUrl?: string): Promise<unknown> {
  const base = resolveBaseUrl(baseUrl);
  return preloadJsonAsset(`${base}experiences/glm-flow/reference/official-config.json`);
}

export function preloadGlmChain(baseUrl?: string): Promise<unknown> {
  const base = resolveBaseUrl(baseUrl);
  return preloadJsonAsset(`${base}experiences/glm-flow/master/demo/continuous/chain.json`);
}

/** Warm the shared Draco WASM decoder + worker via lazy `gltfLoader` (zero static `three` import in entry). */
export function prewarmDracoDecoder(baseUrl?: string): void {
  if (typeof window === "undefined" || typeof Worker === "undefined" || isSaveDataEnabled()) return;
  const base = resolveBaseUrl(baseUrl);
  void prewarmOnce("three:gltfLoader", () => import("./three/gltfLoader"))
    .then((mod) => mod.preloadDracoDecoder(base))
    .catch(() => {});
}

export function prewarmWikiArticle(rawId: string | undefined): void {
  if (!rawId || typeof window === "undefined" || isSaveDataEnabled()) return;
  const canonicalId = resolveKnownWikiRouteId(rawId) ?? rawId.trim();
  if (!canonicalId) return;
  void prewarmOnce("route:wiki", () => import("./pages/WikiPage")).catch(() => {});
  void prewarmOnce("wiki:index", () => import("../content/wiki/index"))
    .then((mod) => mod.ensurePage(canonicalId, { silent: true }))
    .catch(() => {});
}

export function prewarmHomeRoute(search = ""): void {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (params.get("section") === "toc") return;
  const base = resolveBaseUrl();
  void prewarmOnce("route:home", () => import("./pages/HomePage")).catch(() => {});
  if (isSaveDataEnabled()) return;
  void prewarmOnce("home:cityScene", () => import("./intro/cityScene")).catch(() => {});
  void preloadGltfBuffer(`${base}models/compute-city.glb`).catch(() => {});
  prewarmDracoDecoder(base);
}

export function prewarmWikiGraphRoute(): void {
  if (typeof window === "undefined") return;
  void prewarmOnce("route:wiki", () => import("./pages/WikiPage")).catch(() => {});
  void prewarmOnce("route:wiki-graph", () => import("./wiki/WikiCausalGraphView")).catch(() => {});
  if (isSaveDataEnabled()) return;
  // Prefetch graph through reader-store `ensureWikiGraph()` so WikiCausalGraphView reuses the
  // exact same in-flight promise (zero duplicate HTTP fetch even under `no-cache` servers).
  void prewarmOnce("wiki:index", () => import("../content/wiki/index"))
    .then((mod) => mod.ensureWikiGraph())
    .catch(() => {});
}

export function prewarmHardwareRoute(): void {
  if (typeof window === "undefined") return;
  const base = resolveBaseUrl();
  void prewarmOnce("route:experience", () => import("./pages/ExperiencePage")).catch(() => {});
  if (isSaveDataEnabled()) return;
  void prewarmOnce("exp:hardware", () => import("../../experiences/hardware/index.js")).catch(() => {});
  prewarmDracoDecoder(base);
}

export function prewarmModelRoute(search = ""): void {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  void prewarmOnce("route:experience", () => import("./pages/ExperiencePage")).catch(() => {});
  if (isSaveDataEnabled()) return;
  if (params.get("catalog") === "1") {
    void prewarmOnce("exp:model-catalog", () => import("./model/ModelCatalogExplorer")).catch(() => {});
    return;
  }
  const isGlm = resolveModelEdition(params) === "glm-5-3-flash";
  if (isGlm) {
    const base = resolveBaseUrl();
    const view = params.get("view") ?? "play";
    void prewarmOnce("exp:glm-flow", () => import("../../experiences/glm-flow/index.js")).catch(() => {});
    void preloadGlmOfficialConfig(base).catch(() => {});
    if (view === "play") {
      void preloadGlmChain(base).catch(() => {});
    }
  } else {
    void prewarmOnce("exp:qwen-flow", () => import("../../experiences/qwen-flow/index.js")).catch(() => {});
  }
}

export function prewarmJourneyRoute(): void {
  if (typeof window === "undefined" || isSaveDataEnabled()) return;
  void prewarmOnce("route:journey", () => import("./pages/JourneyPage")).catch(() => {});
}

export function prewarmToolsRoute(): void {
  if (typeof window === "undefined") return;
  void prewarmOnce("route:tools", () => import("./pages/ToolsPage")).catch(() => {});
  if (isSaveDataEnabled()) return;
  void prewarmOnce("tools:workbench", () => import("./tools/workbench/InferenceWorkbench")).catch(() => {});
}

/**
 * Parse the initial `window.location.hash` synchronously at bootstrap and kick off parallel
 * module + binary fetches before React renders. Safe no-op on SSR / Save-Data.
 */
export function prewarmInitialHashRoute(rawHash: string): void {
  if (typeof window === "undefined") return;
  const trimmed = rawHash.trim();
  const hashPath = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  const normalized = hashPath.startsWith("/") ? hashPath : `/${hashPath}`;
  const qIdx = normalized.indexOf("?");
  const fIdx = normalized.indexOf("#");
  const endPath =
    qIdx >= 0 && fIdx >= 0 ? Math.min(qIdx, fIdx) : qIdx >= 0 ? qIdx : fIdx >= 0 ? fIdx : normalized.length;
  const pathname = normalized.slice(0, endPath) || "/";
  const search = qIdx >= 0 ? normalized.slice(qIdx, fIdx >= 0 && fIdx > qIdx ? fIdx : undefined) : "";

  if (pathname === "/" || pathname === "/home" || pathname === "/archive/home") {
    const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
    if (params.get("section") !== "toc") {
      prewarmHomeRoute(search);
    }
    return;
  }
  if (pathname === "/wiki") {
    const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
    if (params.get("view") === "graph") {
      prewarmWikiGraphRoute();
    }
    return;
  }
  if (pathname.startsWith("/wiki/")) {
    const rawSlug = pathname.slice("/wiki/".length).split("/")[0] ?? "";
    let decodedSlug = rawSlug;
    try {
      decodedSlug = decodeURIComponent(rawSlug);
    } catch {
      decodedSlug = rawSlug;
    }
    prewarmWikiArticle(decodedSlug);
    return;
  }
  if (pathname === "/journey" || pathname.startsWith("/journey/")) {
    prewarmJourneyRoute();
    return;
  }
  if (pathname === "/hardware" || pathname.startsWith("/hardware/")) {
    prewarmHardwareRoute();
    return;
  }
  if (pathname === "/model" || pathname.startsWith("/model/")) {
    prewarmModelRoute(search);
    return;
  }
  if (pathname === "/tools" || pathname.startsWith("/tools/")) {
    prewarmToolsRoute();
  }
}

/** Prewarm a top-level `SiteNav` route target (module/asset only — never allocates WebGL contexts). */
export function prewarmSiteNavTarget(to: string): void {
  if (typeof window === "undefined" || isSaveDataEnabled()) return;
  const qIdx = to.indexOf("?");
  const pathname = qIdx >= 0 ? to.slice(0, qIdx) : to;
  const search = qIdx >= 0 ? to.slice(qIdx) : "";
  if (pathname === "/" || pathname === "/home") {
    prewarmHomeRoute(search);
  } else if (pathname === "/wiki") {
    const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
    if (params.get("view") === "graph") {
      prewarmWikiGraphRoute();
    }
  } else if (pathname.startsWith("/wiki/")) {
    prewarmWikiArticle(pathname.slice("/wiki/".length));
  } else if (pathname === "/journey" || pathname.startsWith("/journey/")) {
    prewarmJourneyRoute();
  } else if (pathname === "/model" || pathname.startsWith("/model/")) {
    prewarmModelRoute(search);
  } else if (pathname === "/hardware" || pathname.startsWith("/hardware/")) {
    prewarmHardwareRoute();
  } else if (pathname === "/tools" || pathname.startsWith("/tools/")) {
    prewarmToolsRoute();
  }
}

/** Test helper to reset internal preload caches. */
export function resetRoutePreloadForTest(): void {
  modulePreloadCache.clear();
  gltfBufferCache.clear();
  jsonPreloadCache.clear();
}
