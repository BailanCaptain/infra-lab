/**
 * Lightweight Wiki search session decoupled from `virtual:wiki-reader-snapshot` (~74 KiB gz)
 * and `reader-store.ts`. Consumes `reader-bootstrap.ts` (`revision`, `buildRevision`, `liveSyncEpoch`)
 * and runs tiered search in the dedicated `search.worker.ts` thread.
 *
 * When `src/content/wiki/index.ts` is loaded (e.g. on `WikiPage` or in tests using
 * `installReaderSnapshot`), it registers a runtime bridge so both entry points share ONE
 * worker client and honor in-memory snapshots seamlessly.
 */
import { buildRevision, getBootstrapReaderMeta } from "./reader-bootstrap";
import type { Hit, RetrieveOptions } from "./search-core";
import {
  createSearchWorkerClient,
  type ProgressiveRetrieveOptions,
  resolveWikiApiPagesUrl,
  resolveWikiSearchBaseUrl,
} from "./search-worker-client";
import type { TieredIndexSession, TieredPageMeta } from "./tiered-index";

export type { Hit, ProgressiveRetrieveOptions, RetrieveOptions, TieredPageMeta };

export interface SearchReaderBridge {
  readonly getRevision: () => string;
  readonly getSessionEpoch: () => number;
  readonly hasInMemorySearchIndex: () => boolean;
  readonly getInMemoryPagesMeta: () => ReadonlyArray<TieredPageMeta>;
  readonly onFallbackUsed: (loadedRevision: string) => void;
  readonly fallbackPreloadTier0: () => Promise<void>;
  readonly fallbackRetrieve: (query: string, opts?: ProgressiveRetrieveOptions) => Promise<Hit[]>;
}

let readerBridge: SearchReaderBridge | null = null;
let fallbackSession: TieredIndexSession | null = null;
let fallbackSessionKey = "";
let fallbackPagesMeta: ReadonlyArray<TieredPageMeta> = [];

export function registerSearchReaderBridge(bridge: SearchReaderBridge | null): void {
  readerBridge = bridge;
}

async function fetchJsonWithFallbacks(urls: readonly string[], errorLabel: string): Promise<unknown> {
  let lastError: unknown;
  for (let i = 0; i < urls.length; i += 1) {
    const url = urls[i]!;
    const hasNext = i + 1 < urls.length;
    const isApiUrl = url.includes("/api/wiki/");
    try {
      const res = await fetch(url);
      const ct = (res.headers?.get("content-type") ?? "").toLowerCase();
      const offline =
        res.headers?.get("x-wiki-backend-offline") === "1" ||
        res.status === 404 ||
        res.status === 502 ||
        res.status === 503 ||
        res.status === 504 ||
        (res.ok && ct.includes("text/html")) ||
        (!isApiUrl && !res.ok);
      if (offline) {
        lastError = new Error(errorLabel);
        if (hasNext) continue;
        break;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
        const msg = typeof body?.error === "string" && body.error ? body.error : errorLabel;
        throw new Error(msg);
      }
      return await res.json();
    } catch (err) {
      lastError = err;
      if (hasNext) continue;
      break;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(errorLabel);
}

async function ensureStandaloneFallbackSession(): Promise<TieredIndexSession> {
  const meta = getBootstrapReaderMeta();
  const revision = readerBridge ? readerBridge.getRevision() : meta.revision;
  const epoch = readerBridge ? readerBridge.getSessionEpoch() : meta.liveSyncEpoch;
  const searchBaseUrl = resolveWikiSearchBaseUrl();
  const apiPagesUrl = resolveWikiApiPagesUrl();
  const key = `${epoch}:${revision}:${searchBaseUrl}:${apiPagesUrl}`;
  if (fallbackSession && fallbackSessionKey === key) return fallbackSession;

  const { createTieredIndexSession } = await import("./tiered-index");
  const isBuildRev = revision === buildRevision;
  const staticTier0Url = new URL(`tier0-${revision}.json`, searchBaseUrl).href;
  const builtInTier0Url = new URL(`tier0-${buildRevision}.json`, searchBaseUrl).href;
  const apiTier0Url = `${apiPagesUrl}?view=search-tier0&revision=${encodeURIComponent(revision)}`;

  const nextSession = createTieredIndexSession({
    expectedRevision: revision,
    fallbackRevision: isBuildRev ? undefined : buildRevision,
    loadTier0: () =>
      fetchJsonWithFallbacks(
        isBuildRev ? [staticTier0Url] : [apiTier0Url, staticTier0Url, builtInTier0Url],
        "检索索引加载失败，请检查连接后重试。",
      ),
    loadShard: (bucketHex) => {
      const effectiveRev = nextSession.revision ?? revision;
      const useBuildRev = effectiveRev === buildRevision;
      const staticShardUrl = new URL(`shard-${bucketHex}-${effectiveRev}.json`, searchBaseUrl).href;
      const builtInShardUrl = new URL(`shard-${bucketHex}-${buildRevision}.json`, searchBaseUrl).href;
      const apiShardUrl = `${apiPagesUrl}?view=search-shard&bucket=${encodeURIComponent(bucketHex)}&revision=${encodeURIComponent(effectiveRev)}`;
      return fetchJsonWithFallbacks(
        useBuildRev ? [staticShardUrl] : [apiShardUrl, staticShardUrl, builtInShardUrl],
        "检索索引分片加载失败，请检查连接后重试。",
      );
    },
  });
  fallbackSession = nextSession;
  fallbackSessionKey = key;
  fallbackPagesMeta = [];
  return nextSession;
}

const searchWorkerClient = createSearchWorkerClient({
  getRevision: () => (readerBridge ? readerBridge.getRevision() : getBootstrapReaderMeta().revision),
  getSessionEpoch: () =>
    readerBridge ? readerBridge.getSessionEpoch() : getBootstrapReaderMeta().liveSyncEpoch,
  buildRevision,
  onFallbackUsed: (loadedRevision) => {
    readerBridge?.onFallbackUsed(loadedRevision);
  },
  fallbackPreloadTier0: async () => {
    if (readerBridge) {
      await readerBridge.fallbackPreloadTier0();
      return;
    }
    const session = await ensureStandaloneFallbackSession();
    await session.ensureTier0();
    const meta = session.getPagesMeta();
    if (meta.length > 0) fallbackPagesMeta = meta;
  },
  fallbackRetrieve: async (query, opts) => {
    if (readerBridge) {
      return readerBridge.fallbackRetrieve(query, opts);
    }
    const session = await ensureStandaloneFallbackSession();
    const hits = await session.retrieveProgressive(query, opts);
    const meta = session.getPagesMeta();
    if (meta.length > 0) fallbackPagesMeta = meta;
    return hits;
  },
});

/** 预热 Tier-0 索引（打开 ⌘K 或悬停触发按钮时按需触发，绝不预拉取 64 个正文分片）。 */
export function preloadSearchTier0(): Promise<void> {
  if (readerBridge?.hasInMemorySearchIndex()) return Promise.resolve();
  return searchWorkerClient.preloadTier0();
}

/** 返回 Worker / 内存索引已知的轻量页面类型表（用于独立渲染徽章，无需等待完整 wiki-snapshot）。 */
export function getSearchPagesMeta(): ReadonlyArray<TieredPageMeta> {
  const fromWorker = searchWorkerClient.getCachedPagesMeta();
  if (fromWorker.length > 0) return fromWorker;
  if (fallbackPagesMeta.length > 0) return fallbackPagesMeta;
  return readerBridge ? readerBridge.getInMemoryPagesMeta() : [];
}

/**
 * 渐进流式检索入口：浏览器中在独立 Web Worker 内先返回 Tier-0 命中，再按需合并目标分片升级为完整 BM25F 结果；
 * 若当前已安装内存完整快照（如合成测试快照或 `?full=1`），直接本地内存命中且零网络请求。
 */
export async function retrieveProgressive(query: string, opts?: ProgressiveRetrieveOptions): Promise<Hit[]> {
  if (readerBridge?.hasInMemorySearchIndex()) {
    return readerBridge.fallbackRetrieve(query, opts);
  }
  return searchWorkerClient.retrieveProgressive(query, opts);
}

/**
 * 聊天层与前端快捷搜索唯一允许的检索入口。
 */
export async function retrieve(query: string, opts?: RetrieveOptions): Promise<Hit[]> {
  if (readerBridge?.hasInMemorySearchIndex()) {
    return readerBridge.fallbackRetrieve(query, opts);
  }
  return searchWorkerClient.retrieve(query, opts);
}
