/**
 * Dedicated ES Module Web Worker for wiki tiered search.
 * Runs network fetch, JSON.parse, Base64/LEB128 decoding, and BM25F scoring off the main thread.
 * Zero dependency on React, Zod, YAML, Unified, or `sim/*`.
 */

import type { SearchWorkerRequest, SearchWorkerResponse } from "./search-worker-client";
import { createTieredIndexSession, type TieredIndexSession, type TieredPageMeta } from "./tiered-index";

function isOfflineOrFallbackableResponse(res: Response, isApiUrl: boolean): boolean {
  const ct = (res.headers?.get("content-type") ?? "").toLowerCase();
  if (res.headers?.get("x-wiki-backend-offline") === "1") return true;
  if (res.status === 404 || res.status === 502 || res.status === 503 || res.status === 504) return true;
  if (res.ok && ct.includes("text/html")) return true;
  if (!isApiUrl && !res.ok) return true;
  return false;
}

async function fetchJsonWithFallbacks(
  fetchImpl: typeof fetch,
  urls: readonly string[],
  errorLabel: string,
): Promise<unknown> {
  let lastError: unknown;
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i]!;
    const hasNext = i + 1 < urls.length;
    const isApiUrl = url.includes("/api/wiki/");
    // Allow 1 silent retry on transient network / 502-504 error before falling back (RA5).
    const maxAttempts = 2;
    let res: Response | undefined;
    let fetchErr: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const candidate = await fetchImpl(url);
        const transientStatus =
          candidate.status === 502 || candidate.status === 503 || candidate.status === 504;
        if (transientStatus && attempt + 1 < maxAttempts) {
          continue;
        }
        res = candidate;
        fetchErr = undefined;
        break;
      } catch (err) {
        fetchErr = err;
        if (attempt + 1 < maxAttempts) continue;
      }
    }
    if (!res) {
      lastError = fetchErr;
      if (hasNext) continue;
      break;
    }
    if (isOfflineOrFallbackableResponse(res, isApiUrl)) {
      lastError = new Error(errorLabel);
      if (hasNext) continue;
      break;
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      const msg = typeof body?.error === "string" && body.error ? body.error : errorLabel;
      const conflictErr = new Error(msg) as Error & { status?: number };
      conflictErr.status = res.status;
      throw conflictErr;
    }
    try {
      return await res.json();
    } catch (err) {
      lastError = err;
      if (hasNext) continue;
      break;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(errorLabel);
}

export function createSearchWorkerHandler(
  post: (msg: SearchWorkerResponse) => void,
  fetchImpl: typeof fetch = fetch,
): (msg: SearchWorkerRequest) => void {
  let activeRevision = "";
  let activeBuildRevision = "";
  let activeSearchBaseUrl = "";
  let activeApiPagesUrl = "";
  let activeSessionEpoch = 0;
  let sentPagesMetaKey = "";
  let cancelledUpToSeq = 0;
  const cancelledSeqs = new Set<number>();
  let session: TieredIndexSession | null = null;

  const isCancelled = (seq: number): boolean => seq <= cancelledUpToSeq || cancelledSeqs.has(seq);

  const takePagesMetaOnce = (
    targetSession: TieredIndexSession,
    loadedRevision: string,
    candidateMeta?: ReadonlyArray<TieredPageMeta>,
  ): ReadonlyArray<TieredPageMeta> | undefined => {
    const key = `${activeSessionEpoch}:${loadedRevision}`;
    if (sentPagesMetaKey === key) return undefined;
    const meta = candidateMeta && candidateMeta.length > 0 ? candidateMeta : targetSession.getPagesMeta();
    if (meta.length === 0) return undefined;
    sentPagesMetaKey = key;
    return meta;
  };

  const ensureSession = (
    revision: string,
    buildRevision: string,
    searchBaseUrl: string,
    apiPagesUrl: string,
    sessionEpoch = 0,
  ): TieredIndexSession => {
    if (
      session &&
      activeRevision === revision &&
      activeBuildRevision === buildRevision &&
      activeSearchBaseUrl === searchBaseUrl &&
      activeApiPagesUrl === apiPagesUrl &&
      activeSessionEpoch === sessionEpoch
    ) {
      return session;
    }
    activeRevision = revision;
    activeBuildRevision = buildRevision;
    activeSearchBaseUrl = searchBaseUrl;
    activeApiPagesUrl = apiPagesUrl;
    activeSessionEpoch = sessionEpoch;
    sentPagesMetaKey = "";
    cancelledUpToSeq = 0;
    cancelledSeqs.clear();

    const isBuildRev = revision === buildRevision;
    const staticTier0Url = new URL(`tier0-${revision}.json`, searchBaseUrl).href;
    const builtInTier0Url = new URL(`tier0-${buildRevision}.json`, searchBaseUrl).href;
    const apiTier0Url = `${apiPagesUrl}?view=search-tier0&revision=${encodeURIComponent(revision)}`;

    const nextSession = createTieredIndexSession({
      expectedRevision: revision,
      fallbackRevision: isBuildRev ? undefined : buildRevision,
      loadTier0: () =>
        fetchJsonWithFallbacks(
          fetchImpl,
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
          fetchImpl,
          useBuildRev ? [staticShardUrl] : [apiShardUrl, staticShardUrl, builtInShardUrl],
          "检索索引分片加载失败，请检查连接后重试。",
        );
      },
    });
    session = nextSession;
    return nextSession;
  };

  return (msg: SearchWorkerRequest) => {
    if (msg.type === "init") {
      const nextSession = ensureSession(
        msg.revision,
        msg.buildRevision,
        msg.searchBaseUrl,
        msg.apiPagesUrl,
        msg.sessionEpoch ?? 0,
      );
      if (msg.preloadTier0) {
        void nextSession
          .ensureTier0()
          .then(() => {
            if (session === nextSession && activeRevision === msg.revision) {
              const loadedRevision = nextSession.revision ?? msg.revision;
              const pagesMeta = takePagesMetaOnce(nextSession, loadedRevision);
              post({
                type: "tier0-ready",
                revision: msg.revision,
                loadedRevision,
                usedFallback: loadedRevision !== msg.revision,
                ...(pagesMeta ? { pagesMeta } : {}),
              });
            }
          })
          .catch(() => {
            // Preload errors are surfaced on actual user queries so retry UI works cleanly.
          });
      }
      return;
    }

    if (msg.type === "cancel") {
      if (msg.upToSeq !== undefined && msg.upToSeq > cancelledUpToSeq) {
        cancelledUpToSeq = msg.upToSeq;
      }
      if (msg.seqs) {
        for (const s of msg.seqs) cancelledSeqs.add(s);
        if (cancelledSeqs.size > 256) {
          for (const s of cancelledSeqs) {
            if (cancelledSeqs.size <= 128) break;
            cancelledSeqs.delete(s);
          }
        }
      }
      return;
    }

    if (msg.type === "query") {
      const { seq, revision, query, opts, streamTier0 } = msg;
      if (isCancelled(seq) || revision !== activeRevision || !session) {
        post({ type: "cancelled", seq, revision });
        return;
      }
      const targetSession = session;
      const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
      const shardsBefore = targetSession.getLoadedShardCount();
      let emittedCompleteTier0 = false;

      void targetSession
        .retrieveProgressive(query, {
          ...opts,
          onTier0: streamTier0
            ? (snap) => {
                if (isCancelled(seq) || revision !== activeRevision || session !== targetSession) return;
                if (snap.isComplete) {
                  // Deduplicate: final-hits fires immediately after with identical hits & pagesMeta.
                  emittedCompleteTier0 = true;
                  return;
                }
                const loadedRevision = targetSession.revision ?? revision;
                const pagesMeta = takePagesMetaOnce(targetSession, loadedRevision, snap.pagesMeta);
                post({
                  type: "tier0-hits",
                  seq,
                  revision,
                  loadedRevision,
                  usedFallback: loadedRevision !== revision,
                  hits: snap.hits,
                  ...(pagesMeta ? { pagesMeta } : {}),
                  isComplete: snap.isComplete,
                });
              }
            : undefined,
        })
        .then(
          (hits) => {
            if (isCancelled(seq) || revision !== activeRevision || session !== targetSession) {
              post({ type: "cancelled", seq, revision });
              return;
            }
            const elapsedMs = Math.max(
              0,
              (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt,
            );
            const loadedRevision = targetSession.revision ?? revision;
            const pagesMeta = takePagesMetaOnce(targetSession, loadedRevision);
            post({
              type: "final-hits",
              seq,
              revision,
              loadedRevision,
              usedFallback: loadedRevision !== revision,
              hits,
              ...(pagesMeta ? { pagesMeta } : {}),
              fetchedShards: emittedCompleteTier0
                ? 0
                : Math.max(0, targetSession.getLoadedShardCount() - shardsBefore),
              elapsedMs,
            });
          },
          (error) => {
            if (isCancelled(seq) || revision !== activeRevision || session !== targetSession) {
              post({ type: "cancelled", seq, revision });
              return;
            }
            post({
              type: "error",
              seq,
              revision,
              message: error instanceof Error ? error.message : String(error),
            });
          },
        );
    }
  };
}

const workerScope =
  typeof self !== "undefined" &&
  typeof window === "undefined" &&
  typeof (self as unknown as { postMessage?: unknown }).postMessage === "function"
    ? (self as unknown as {
        postMessage(msg: SearchWorkerResponse): void;
        onmessage: ((ev: MessageEvent<SearchWorkerRequest>) => void) | null;
      })
    : null;

if (workerScope) {
  const handle = createSearchWorkerHandler((msg) => workerScope.postMessage(msg));
  workerScope.onmessage = (event) => {
    handle(event.data);
  };
}
