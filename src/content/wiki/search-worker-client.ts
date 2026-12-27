import type { Hit, RetrieveOptions } from "./search-core";
import type { TieredPageMeta, TieredProgressiveSnapshot } from "./tiered-index";

export type SearchWorkerRequest =
  | {
      readonly type: "init";
      readonly revision: string;
      readonly buildRevision: string;
      readonly searchBaseUrl: string;
      readonly apiPagesUrl: string;
      readonly sessionEpoch?: number | undefined;
      readonly preloadTier0?: boolean | undefined;
    }
  | {
      readonly type: "query";
      readonly seq: number;
      readonly revision: string;
      readonly query: string;
      readonly opts?: RetrieveOptions | undefined;
      readonly streamTier0?: boolean | undefined;
    }
  | {
      readonly type: "cancel";
      readonly upToSeq?: number | undefined;
      readonly seqs?: readonly number[] | undefined;
    };

export type SearchWorkerResponse =
  | {
      readonly type: "tier0-ready";
      readonly revision: string;
      readonly loadedRevision?: string | undefined;
      readonly usedFallback?: boolean | undefined;
      readonly pagesMeta?: ReadonlyArray<TieredPageMeta> | undefined;
    }
  | {
      readonly type: "tier0-hits";
      readonly seq: number;
      readonly revision: string;
      readonly loadedRevision?: string | undefined;
      readonly usedFallback?: boolean | undefined;
      readonly hits: Hit[];
      readonly pagesMeta?: ReadonlyArray<TieredPageMeta> | undefined;
      readonly isComplete: boolean;
    }
  | {
      readonly type: "final-hits";
      readonly seq: number;
      readonly revision: string;
      readonly loadedRevision?: string | undefined;
      readonly usedFallback?: boolean | undefined;
      readonly hits: Hit[];
      readonly pagesMeta?: ReadonlyArray<TieredPageMeta> | undefined;
      readonly fetchedShards: number;
      readonly elapsedMs: number;
    }
  | { readonly type: "cancelled"; readonly seq: number; readonly revision: string }
  | {
      readonly type: "error";
      readonly seq: number;
      readonly revision: string;
      readonly message: string;
    };

export interface SearchWorkerLike {
  postMessage(message: SearchWorkerRequest): void;
  terminate(): void;
  onmessage: ((event: { readonly data: SearchWorkerResponse }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessageerror?: ((event: unknown) => void) | null;
}

export interface ProgressiveRetrieveOptions extends RetrieveOptions {
  readonly onTier0?: ((snap: TieredProgressiveSnapshot) => void) | undefined;
  readonly cancelPrevious?: boolean | undefined;
}

export interface SearchWorkerClient {
  preloadTier0(): Promise<void>;
  retrieve(query: string, opts?: RetrieveOptions): Promise<Hit[]>;
  retrieveProgressive(query: string, opts?: ProgressiveRetrieveOptions): Promise<Hit[]>;
  cancelPending(): void;
  getCachedPagesMeta(): ReadonlyArray<TieredPageMeta>;
  isWorkerBroken(): boolean;
  dispose(): void;
}

export function resolveWikiSearchBaseUrl(baseUrl?: string, pageHref?: string): string {
  const envBase = (import.meta as { readonly env?: { readonly BASE_URL?: string } }).env?.BASE_URL;
  const rawBase = baseUrl ?? envBase ?? "./";
  const normalizedBase = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;
  const anchor = pageHref ?? (typeof window !== "undefined" ? window.location.href : "http://localhost/");
  return new URL(`${normalizedBase}wiki-search/`, anchor).href;
}

export function resolveWikiApiPagesUrl(origin?: string): string {
  const base = origin ?? (typeof window !== "undefined" ? window.location.origin : "http://localhost");
  return new URL("/api/wiki/pages", base).href;
}

interface PendingQuery {
  readonly seq: number;
  readonly revision: string;
  readonly query: string;
  readonly opts?: ProgressiveRetrieveOptions | undefined;
  readonly resolve: (hits: Hit[]) => void;
  readonly reject: (err: unknown) => void;
}

export function createSearchWorkerClient(config: {
  readonly getRevision: () => string;
  readonly getSessionEpoch?: (() => number) | undefined;
  readonly buildRevision: string;
  readonly onFallbackUsed?: ((loadedRevision: string, expectedRevision: string) => void) | undefined;
  readonly fallbackRetrieve: (query: string, opts?: ProgressiveRetrieveOptions) => Promise<Hit[]>;
  readonly fallbackPreloadTier0?: (() => Promise<void>) | undefined;
  readonly createWorker?: (() => SearchWorkerLike) | undefined;
  readonly canUseWorker?: (() => boolean) | undefined;
  readonly resolveSearchBaseUrl?: (() => string) | undefined;
  readonly resolveApiPagesUrl?: (() => string) | undefined;
}): SearchWorkerClient {
  let worker: SearchWorkerLike | null = null;
  let workerBroken = false;
  let initializedRevision: string | null = null;
  let initializedSessionEpoch = -1;
  let seqCounter = 0;
  let cachedPagesMeta: ReadonlyArray<TieredPageMeta> = [];
  const pending = new Map<number, PendingQuery>();

  const defaultCanUseWorker = () => typeof window !== "undefined" && typeof Worker === "function";

  const failWorkerAndFallback = () => {
    workerBroken = true;
    initializedRevision = null;
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // ignore termination error
      }
      worker = null;
    }
    const inflight = [...pending.values()];
    pending.clear();
    for (const item of inflight) {
      void config.fallbackRetrieve(item.query, item.opts).then(item.resolve, item.reject);
    }
  };

  const ensureWorker = (preloadTier0 = false): SearchWorkerLike | null => {
    if (workerBroken) return null;
    const allowed = (config.canUseWorker ?? defaultCanUseWorker)();
    if (!allowed) return null;
    if (!worker) {
      try {
        const created = config.createWorker
          ? config.createWorker()
          : (new Worker(new URL("./search.worker.ts", import.meta.url), {
              type: "module",
            }) as unknown as SearchWorkerLike);
        created.onmessage = (event) => {
          const msg = event.data;
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "tier0-ready") {
            if (initializedRevision !== null && msg.revision !== initializedRevision) return;
            if (msg.usedFallback || (msg.loadedRevision && msg.loadedRevision !== msg.revision)) {
              config.onFallbackUsed?.(msg.loadedRevision ?? config.buildRevision, msg.revision);
            }
            if (msg.pagesMeta && msg.pagesMeta.length > 0) cachedPagesMeta = msg.pagesMeta;
            return;
          }
          // Always harvest the once-per-session `pagesMeta` even if this query seq was cancelled while in flight.
          if (
            (msg.type === "tier0-hits" || msg.type === "final-hits") &&
            (initializedRevision === null || msg.revision === initializedRevision) &&
            msg.pagesMeta &&
            msg.pagesMeta.length > 0
          ) {
            cachedPagesMeta = msg.pagesMeta;
          }
          const entry = pending.get(msg.seq);
          if (!entry) return;
          if (msg.type === "tier0-hits") {
            if (msg.usedFallback || (msg.loadedRevision && msg.loadedRevision !== msg.revision)) {
              config.onFallbackUsed?.(msg.loadedRevision ?? config.buildRevision, msg.revision);
            }
            entry.opts?.onTier0?.({
              hits: msg.hits,
              isComplete: msg.isComplete,
              pagesMeta: msg.pagesMeta ?? cachedPagesMeta,
            });
            return;
          }
          pending.delete(msg.seq);
          if (msg.type === "final-hits") {
            if (msg.usedFallback || (msg.loadedRevision && msg.loadedRevision !== msg.revision)) {
              config.onFallbackUsed?.(msg.loadedRevision ?? config.buildRevision, msg.revision);
            }
            entry.resolve(msg.hits);
            return;
          }
          if (msg.type === "cancelled") {
            entry.resolve([]);
            return;
          }
          if (msg.type === "error") {
            entry.reject(new Error(msg.message));
          }
        };
        created.onerror = () => {
          failWorkerAndFallback();
        };
        created.onmessageerror = () => {
          failWorkerAndFallback();
        };
        worker = created;
      } catch {
        workerBroken = true;
        return null;
      }
    }
    const revision = config.getRevision();
    const sessionEpoch = config.getSessionEpoch?.() ?? 0;
    const epochChanged = initializedSessionEpoch !== sessionEpoch;
    if (initializedRevision !== revision || epochChanged || preloadTier0) {
      if (initializedRevision !== null && (initializedRevision !== revision || epochChanged)) {
        cachedPagesMeta = [];
        const staleSeqs: number[] = [];
        for (const [oldSeq, oldEntry] of [...pending.entries()]) {
          if (oldEntry.revision !== revision || epochChanged) {
            staleSeqs.push(oldSeq);
            pending.delete(oldSeq);
            oldEntry.resolve([]);
          }
        }
        if (staleSeqs.length > 0) {
          try {
            worker.postMessage({ type: "cancel", seqs: staleSeqs });
          } catch {
            // handled below if init postMessage fails
          }
        }
      }
      const searchBaseUrl = (config.resolveSearchBaseUrl ?? resolveWikiSearchBaseUrl)();
      const apiPagesUrl = (config.resolveApiPagesUrl ?? resolveWikiApiPagesUrl)();
      try {
        worker.postMessage({
          type: "init",
          revision,
          buildRevision: config.buildRevision,
          searchBaseUrl,
          apiPagesUrl,
          ...(sessionEpoch > 0 ? { sessionEpoch } : {}),
          ...(preloadTier0 ? { preloadTier0: true } : {}),
        });
        initializedRevision = revision;
        initializedSessionEpoch = sessionEpoch;
      } catch {
        failWorkerAndFallback();
        return null;
      }
    }
    return worker;
  };

  const runQuery = (
    query: string,
    opts?: ProgressiveRetrieveOptions,
    streamTier0 = false,
  ): Promise<Hit[]> => {
    const activeWorker = ensureWorker(false);
    if (!activeWorker) {
      return config.fallbackRetrieve(query, opts);
    }
    const revision = config.getRevision();
    const seq = ++seqCounter;
    if (opts?.cancelPrevious) {
      const toCancel: number[] = [];
      for (const [oldSeq, oldEntry] of [...pending.entries()]) {
        if (oldEntry.opts?.cancelPrevious) {
          toCancel.push(oldSeq);
          pending.delete(oldSeq);
          oldEntry.resolve([]);
        }
      }
      if (toCancel.length > 0) {
        try {
          activeWorker.postMessage({ type: "cancel", seqs: toCancel });
        } catch {
          failWorkerAndFallback();
          return config.fallbackRetrieve(query, opts);
        }
      }
    }

    const cleanOpts: RetrieveOptions | undefined = opts
      ? {
          ...(opts.limit !== undefined ? { limit: opts.limit } : {}),
          ...(opts.expand !== undefined ? { expand: opts.expand } : {}),
          ...(opts.expansionLimit !== undefined ? { expansionLimit: opts.expansionLimit } : {}),
          ...(opts.corpus !== undefined ? { corpus: opts.corpus } : {}),
        }
      : undefined;

    return new Promise<Hit[]>((resolve, reject) => {
      pending.set(seq, { seq, revision, query, opts, resolve, reject });
      try {
        activeWorker.postMessage({
          type: "query",
          seq,
          revision,
          query,
          ...(cleanOpts ? { opts: cleanOpts } : {}),
          streamTier0,
        });
      } catch {
        pending.delete(seq);
        failWorkerAndFallback();
        void config.fallbackRetrieve(query, opts).then(resolve, reject);
      }
    });
  };

  return {
    async preloadTier0() {
      const activeWorker = ensureWorker(true);
      if (!activeWorker) {
        await config.fallbackPreloadTier0?.();
      }
    },
    retrieve(query, opts) {
      return runQuery(query, opts, false);
    },
    retrieveProgressive(query, opts) {
      return runQuery(query, opts, true);
    },
    cancelPending() {
      const toCancel: number[] = [];
      for (const [oldSeq, oldEntry] of [...pending.entries()]) {
        if (oldEntry.opts?.cancelPrevious) {
          toCancel.push(oldSeq);
          pending.delete(oldSeq);
          oldEntry.resolve([]);
        }
      }
      if (!worker || toCancel.length === 0) return;
      try {
        worker.postMessage({ type: "cancel", seqs: toCancel });
      } catch {
        // ignore cancel error
      }
    },
    getCachedPagesMeta: () => cachedPagesMeta,
    isWorkerBroken: () => workerBroken,
    dispose() {
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // ignore
        }
        worker = null;
      }
      initializedRevision = null;
      for (const entry of pending.values()) {
        entry.resolve([]);
      }
      pending.clear();
    },
  };
}
