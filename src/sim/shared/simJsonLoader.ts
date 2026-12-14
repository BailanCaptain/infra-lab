export type SimDatasetId = "kernels" | "corpus" | "modelslim" | "forwardWindows" | "headers";

export class SimDataLoadError extends Error {
  readonly datasetId: SimDatasetId;
  readonly offline: boolean;

  constructor(datasetId: SimDatasetId, message: string, offline = false, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "SimDataLoadError";
    this.datasetId = datasetId;
    this.offline = offline;
  }
}

export interface SimJsonLoaderOptions {
  readonly fetchImpl?: typeof fetch;
  readonly cacheStorage?: CacheStorage | null;
  readonly disableNodeFsFallback?: boolean;
  readonly maxRetries?: number;
  readonly timeoutMs?: number;
}

export interface SimJsonLoader<T> {
  readonly datasetId: SimDatasetId;
  readonly assetUrl: URL;
  isLoaded(): boolean;
  isLoading(): boolean;
  getError(): SimDataLoadError | null;
  getVersion(): number;
  subscribe(listener: () => void): () => void;
  tryGet(opts?: SimJsonLoaderOptions): T | null;
  getOrThrow(opts?: SimJsonLoaderOptions): T;
  ensureLoaded(opts?: SimJsonLoaderOptions): Promise<T>;
  resetForTest(): void;
}

const CACHE_NAMESPACE = "infra-lab-sim-json-v1";

type NodeBuiltinGetter = (id: string) => Record<string, unknown> | undefined;

let globalTestOptions: SimJsonLoaderOptions | null = null;
const loaderRegistry = new Map<SimDatasetId, SimJsonLoader<unknown>>();

export function setGlobalSimJsonLoaderOptionsForTest(opts: SimJsonLoaderOptions | null): void {
  globalTestOptions = opts;
}

export function getSimJsonLoader(id: SimDatasetId): SimJsonLoader<unknown> | undefined {
  return loaderRegistry.get(id);
}

/** Resolve a public/ static path against an explicit app base URL (safe in both main thread and Worker). */
export function resolvePublicAssetUrl(relPath: string, appBaseUrl: string): URL {
  const normalizedBase = appBaseUrl.endsWith("/") ? appBaseUrl : `${appBaseUrl}/`;
  const normalizedRel = relPath.replace(/^\/+/, "");
  return new URL(normalizedRel, normalizedBase);
}

function getNodeBuiltin(id: string): Record<string, unknown> | undefined {
  const proc =
    typeof process !== "undefined"
      ? (process as unknown as { getBuiltinModule?: NodeBuiltinGetter })
      : undefined;
  return typeof proc?.getBuiltinModule === "function" ? proc.getBuiltinModule(id) : undefined;
}

function mergeOptions(opts?: SimJsonLoaderOptions): SimJsonLoaderOptions | undefined {
  if (!globalTestOptions) return opts;
  if (!opts) return globalTestOptions;
  return { ...globalTestOptions, ...opts };
}

function datasetFileBasename(url: URL): string {
  const idx = url.pathname.lastIndexOf("/");
  return idx >= 0 ? url.pathname.slice(idx + 1) : url.pathname;
}

/**
 * Only persist/reuse immutable CacheStorage entries for content-hashed production asset URLs
 * (e.g. `modelslim-B7x9Kq2a.json`). Unversioned dev URLs such as `/src/.../modelslim.json`
 * bypass persistent CacheStorage so regenerated datasets are never stale across reloads.
 */
function isImmutableVersionedAssetUrl(url: URL): boolean {
  if (url.pathname.includes("/src/")) return false;
  return /-[A-Za-z0-9_-]{6,}\.json$/i.test(datasetFileBasename(url));
}

function matchesDatasetFile(pathname: string, datasetId: SimDatasetId, activeBasename: string): boolean {
  const idx = pathname.lastIndexOf("/");
  const base = idx >= 0 ? pathname.slice(idx + 1) : pathname;
  if (!base.endsWith(".json")) return false;
  if (base === activeBasename) return false;
  const stem = datasetId === "corpus" ? "public" : datasetId;
  return (
    base.startsWith(`${stem}-`) ||
    base === `${stem}.json` ||
    base.startsWith(`${datasetId}-`) ||
    base === `${datasetId}.json`
  );
}

async function pruneStaleRevisions(
  cache: Cache,
  datasetId: SimDatasetId,
  activeHref: string,
  activeUrl: URL,
): Promise<void> {
  if (typeof cache.keys !== "function") return;
  const activeBasename = datasetFileBasename(activeUrl);
  const requests = await cache.keys();
  await Promise.all(
    requests.map(async (req) => {
      if (req.url === activeHref) return;
      try {
        const parsed = new URL(req.url);
        if (matchesDatasetFile(parsed.pathname, datasetId, activeBasename)) {
          await cache.delete(req);
        }
      } catch {
        // Ignore malformed cache keys.
      }
    }),
  );
}

function isOfflineNavigator(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function createSimJsonLoader<T>(
  datasetId: SimDatasetId,
  assetUrl: URL,
  validate: (raw: unknown) => T,
): SimJsonLoader<T> {
  let hydrated: T | null = null;
  let inflight: Promise<T> | null = null;
  let lastError: SimDataLoadError | null = null;
  let version = 0;
  const listeners = new Set<() => void>();

  const notify = () => {
    version++;
    for (const fn of listeners) fn();
  };

  function tryHydrateNodeSync(rawOpts?: SimJsonLoaderOptions): T | null {
    if (hydrated !== null) return hydrated;
    const opts = mergeOptions(rawOpts);
    if (opts?.disableNodeFsFallback || opts?.fetchImpl || assetUrl.protocol !== "file:") return null;
    const fs = getNodeBuiltin("node:fs") as
      | { readFileSync?: (target: URL, encoding: string) => string }
      | undefined;
    if (!fs?.readFileSync) return null;
    const parsed = validate(JSON.parse(fs.readFileSync(assetUrl, "utf8")));
    hydrated = parsed;
    lastError = null;
    return parsed;
  }

  async function loadViaNetworkOrCache(rawOpts?: SimJsonLoaderOptions): Promise<T> {
    const opts = mergeOptions(rawOpts);

    // 1. Node >= 22 / Vitest / tsx CLI file:// async fallback (zero static node:fs imports)
    if (!opts?.disableNodeFsFallback && !opts?.fetchImpl && assetUrl.protocol === "file:") {
      const fsp = getNodeBuiltin("node:fs/promises") as
        | { readFile?: (target: URL, encoding: string) => Promise<string> }
        | undefined;
      if (fsp?.readFile) {
        return validate(JSON.parse(await fsp.readFile(assetUrl, "utf8")));
      }
    }

    const href = assetUrl.href;
    const usePersistentCache = isImmutableVersionedAssetUrl(assetUrl);
    const cacheApi = !usePersistentCache
      ? null
      : opts?.cacheStorage === undefined
        ? typeof globalThis.caches !== "undefined"
          ? globalThis.caches
          : null
        : opts.cacheStorage;
    let cache: Cache | null = null;
    if (cacheApi) {
      try {
        cache = await cacheApi.open(CACHE_NAMESPACE);
        const hit = await cache.match(href);
        if (hit) {
          return validate(await hit.json());
        }
      } catch {
        cache = null;
      }
    }

    const doFetch = opts?.fetchImpl ?? globalThis.fetch;
    if (typeof doFetch !== "function") {
      throw new SimDataLoadError(datasetId, `当前运行环境不支持 fetch 加载 ${datasetId}`);
    }

    const maxRetries = opts?.maxRetries ?? 2;
    const timeoutMs = opts?.timeoutMs ?? 15_000;
    let lastCause: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        const init: RequestInit = {
          headers: { Accept: "application/json" },
          ...(controller ? { signal: controller.signal } : {}),
        };
        const res = await doFetch(href, init);
        if (!res.ok) {
          const retryable =
            res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
          if (!retryable || attempt === maxRetries) {
            throw new SimDataLoadError(datasetId, `加载 ${datasetId} 数据失败（HTTP ${res.status}）`);
          }
          lastCause = new Error(`HTTP ${res.status}`);
        } else {
          const cloned = cache ? res.clone() : null;
          const json: unknown = await res.json();
          let parsed: T;
          try {
            parsed = validate(json);
          } catch (validationErr) {
            throw new SimDataLoadError(
              datasetId,
              validationErr instanceof Error ? validationErr.message : `${datasetId} 数据校验失败`,
              false,
              validationErr,
            );
          }
          if (cache && cloned) {
            void cache
              .put(href, cloned)
              .then(() => pruneStaleRevisions(cache!, datasetId, href, assetUrl))
              .catch(() => {});
          }
          return parsed;
        }
      } catch (err) {
        if (err instanceof SimDataLoadError) throw err;
        lastCause = err;
        if (attempt === maxRetries) break;
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
      await new Promise((resolve) => setTimeout(resolve, 150 * 3 ** attempt));
    }

    const offline = isOfflineNavigator();
    throw new SimDataLoadError(
      datasetId,
      offline
        ? `当前处于离线状态且本地尚未缓存 ${datasetId} 数据，请联网后重试。`
        : `网络波动导致 ${datasetId} 数据载入失败，请点击重试。`,
      offline,
      lastCause,
    );
  }

  function ensureLoaded(opts?: SimJsonLoaderOptions): Promise<T> {
    if (hydrated !== null) return Promise.resolve(hydrated);
    if (inflight !== null) return inflight;
    const p = loadViaNetworkOrCache(opts).then(
      (val) => {
        hydrated = val;
        lastError = null;
        inflight = null;
        notify();
        return val;
      },
      (err) => {
        const wrapped =
          err instanceof SimDataLoadError
            ? err
            : new SimDataLoadError(
                datasetId,
                err instanceof Error ? err.message : String(err),
                isOfflineNavigator(),
                err,
              );
        lastError = wrapped;
        inflight = null;
        notify();
        throw wrapped;
      },
    );
    inflight = p;
    notify();
    return p;
  }

  const loader: SimJsonLoader<T> = {
    datasetId,
    assetUrl,
    isLoaded: () => hydrated !== null,
    isLoading: () => inflight !== null,
    getError: () => lastError,
    getVersion: () => version,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    tryGet: (opts) => hydrated ?? tryHydrateNodeSync(opts),
    getOrThrow: (opts) => {
      const val = hydrated ?? tryHydrateNodeSync(opts);
      if (val === null) {
        throw (
          lastError ??
          new SimDataLoadError(datasetId, `${datasetId} 数据尚未完成异步水合，请先调用 ensureLoaded()`)
        );
      }
      return val;
    },
    ensureLoaded,
    resetForTest: () => {
      hydrated = null;
      inflight = null;
      lastError = null;
      notify();
    },
  };

  loaderRegistry.set(datasetId, loader as SimJsonLoader<unknown>);
  return loader;
}

export function createSyncedObjectBinding<T extends object>(
  loader: SimJsonLoader<unknown>,
  resolve: () => T,
): T {
  const live = { ...resolve() } as T;
  const sync = () => {
    const next = resolve();
    for (const key of Reflect.ownKeys(live)) {
      if (!Reflect.has(next, key)) {
        Reflect.deleteProperty(live, key);
      }
    }
    Object.assign(live, next);
  };
  loader.subscribe(sync);
  return live;
}

export function createSyncedArrayBinding<T>(
  loader: SimJsonLoader<unknown>,
  resolve: () => readonly T[],
): readonly T[] {
  const live: T[] = [...resolve()];
  loader.subscribe(() => {
    const next = resolve();
    live.splice(0, live.length, ...next);
  });
  return live;
}
