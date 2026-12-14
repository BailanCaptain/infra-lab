import type { IncomingMessage, ServerResponse } from "node:http";
import { diagramRefs } from "../scripts/wiki/diagrams";
import { type PackedHastNode, packCompiledNode } from "../src/content/wiki/hast-pack";
import { serializeSearchIndex } from "../src/content/wiki/retrieve";
import { extractReaderGraph, ID_RE, resolveCanonicalPageId } from "../src/content/wiki/schema";
import { encodeTieredSearchIndex } from "../src/content/wiki/tiered-index";
import { matchesIfNoneMatch, parseWikiUrl, send, sendNotModified } from "./http";
import {
  getRecentSnapshotByRevision,
  readReaderSnapshot,
  readReaderSnapshotBase,
  type Snapshot,
} from "./snapshot";

type LightRegistryPage = Omit<
  Snapshot["registry"]["pages"][number],
  "sources" | "rawSources" | "relations" | "backlinks"
> & {
  readonly hasSources: boolean;
};

interface LightRegistry {
  readonly version: Snapshot["registry"]["version"];
  readonly pages: LightRegistryPage[];
}

interface SnapshotPagesCache {
  lightRegistry?: LightRegistry;
  graph?: ReturnType<typeof extractReaderGraph>;
  searchIndex?: ReturnType<typeof serializeSearchIndex>;
  tieredSearch?: ReturnType<typeof encodeTieredSearchIndex>;
  diagramById?: Map<string, string>;
  pageTextByFile?: Map<string, string>;
  effectiveTextByFile?: Map<string, string>;
  pageById?: Map<string, Snapshot["registry"]["pages"][number]>;
  skippedIds?: Set<string>;
  readonly packedByFile: Map<string, PackedHastNode>;
}

const derivedBySnapshot = new WeakMap<Snapshot, SnapshotPagesCache>();

function getDerivedCache(snapshot: Snapshot): SnapshotPagesCache {
  let cache = derivedBySnapshot.get(snapshot);
  if (!cache) {
    cache = { packedByFile: new Map() };
    derivedBySnapshot.set(snapshot, cache);
  }
  return cache;
}

function getLightRegistry(snapshot: Snapshot): LightRegistry {
  const cache = getDerivedCache(snapshot);
  if (!cache.lightRegistry) {
    cache.lightRegistry = {
      ...snapshot.registry,
      pages: snapshot.registry.pages.map(
        ({ sources, rawSources: _rawSources, relations: _relations, backlinks: _backlinks, ...light }) => ({
          ...light,
          hasSources: sources.length > 0,
        }),
      ),
    };
  }
  return cache.lightRegistry;
}

function getGraph(snapshot: Snapshot): ReturnType<typeof extractReaderGraph> {
  const cache = getDerivedCache(snapshot);
  if (!cache.graph) {
    cache.graph = extractReaderGraph(snapshot.revision, snapshot.registry.pages);
  }
  return cache.graph;
}

function getSearchIndex(snapshot: Snapshot): ReturnType<typeof serializeSearchIndex> {
  const cache = getDerivedCache(snapshot);
  if (!cache.searchIndex) {
    cache.searchIndex = serializeSearchIndex(snapshot.index, snapshot.revision);
  }
  return cache.searchIndex;
}

function getTieredSearch(snapshot: Snapshot): ReturnType<typeof encodeTieredSearchIndex> {
  const cache = getDerivedCache(snapshot);
  if (!cache.tieredSearch) {
    cache.tieredSearch = encodeTieredSearchIndex(snapshot.index, snapshot.revision);
  }
  return cache.tieredSearch;
}

function getPageLookups(snapshot: Snapshot) {
  const cache = getDerivedCache(snapshot);
  if (!cache.pageById) {
    cache.pageById = new Map(snapshot.registry.pages.map((p) => [p.id, p]));
  }
  if (!cache.pageTextByFile) {
    cache.pageTextByFile = new Map(snapshot.pageTexts.map((p) => [p.file, p.text]));
  }
  if (!cache.effectiveTextByFile) {
    cache.effectiveTextByFile = new Map(snapshot.effectivePageTexts.map((p) => [p.file, p.text]));
  }
  if (!cache.diagramById) {
    cache.diagramById = new Map(snapshot.diagrams.map((d) => [d.id, d.svg]));
  }
  if (!cache.skippedIds) {
    cache.skippedIds = new Set(snapshot.skipped.map((s) => s.id));
  }
  return {
    pageById: cache.pageById,
    pageTextByFile: cache.pageTextByFile,
    effectiveTextByFile: cache.effectiveTextByFile,
    diagramById: cache.diagramById,
    skippedIds: cache.skippedIds,
    packedByFile: cache.packedByFile,
  };
}

const REVISION_RE = /^[a-f0-9]{64}$/;
const BUCKET_RE = /^[0-3][0-9a-f]$/;
const PAGE_DETAIL_RE = /^\/api\/wiki\/pages\/([^/]+)$/;

type TargetSnapshotResult =
  | { readonly ok: true; readonly snapshot: Snapshot; readonly pinned: boolean }
  | {
      readonly ok: false;
      readonly status: number;
      readonly error: string;
      readonly currentRevision?: string;
    };

function resolveTargetSnapshot(
  root: string,
  latest: Snapshot,
  requestedRevision: string | null,
): TargetSnapshotResult {
  if (!requestedRevision) {
    return { ok: true, snapshot: latest, pinned: false };
  }
  if (!REVISION_RE.test(requestedRevision)) {
    return { ok: false, status: 400, error: "无效的版本号" };
  }
  if (requestedRevision === latest.revision) {
    return { ok: true, snapshot: latest, pinned: true };
  }
  const recent = getRecentSnapshotByRevision(root, requestedRevision);
  if (recent) {
    return { ok: true, snapshot: recent, pinned: true };
  }
  return {
    ok: false,
    status: 409,
    error: "知识库版本已更新，请刷新页面",
    currentRevision: latest.revision,
  };
}

function parsePaginationParams(
  url: URL,
):
  | { readonly paginated: false }
  | { readonly paginated: true; readonly offset: number; readonly limit: number }
  | { readonly error: string } {
  const rawOffset = url.searchParams.get("offset");
  const rawLimit = url.searchParams.get("limit");
  if (rawOffset === null && rawLimit === null) return { paginated: false };
  const offset =
    rawOffset === null ? 0 : /^\d+$/.test(rawOffset) ? Number.parseInt(rawOffset, 10) : Number.NaN;
  const limit = rawLimit === null ? 50 : /^\d+$/.test(rawLimit) ? Number.parseInt(rawLimit, 10) : Number.NaN;
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 500
  ) {
    return { error: "无效的分页参数" };
  }
  return { paginated: true, offset, limit };
}

/**
 * Slimmed local reader API:
 * - `GET /api/wiki/pages` -> lightweight `{ kind: "manifest", revision, registry, skipped }` (~185 KB)
 * - `GET /api/wiki/pages?offset=&limit=` -> paginated manifest slice
 * - `GET /api/wiki/pages/:id[?revision=&includeText=0|1]` -> single-page `packedCompiled` + referenced SVGs
 * - `GET /api/wiki/pages?view=graph|search-tier0|search-shard&bucket=00..3f|search-index` -> on-demand views
 * - `GET /api/wiki/pages?full=1` -> backward-compatible full `ReaderSnapshot`
 * - `?revalidate=1` -> bypasses watcher TTL and forces immediate async `lstat` verification
 */
export async function handlePages(req: IncomingMessage, res: ServerResponse, root: string): Promise<boolean> {
  const url = parseWikiUrl(req, res);
  if (!url) return true;
  const isListRoute = url.pathname === "/api/wiki/pages";
  const pageMatch = !isListRoute ? PAGE_DETAIL_RE.exec(url.pathname) : null;
  if (!isListRoute && !pageMatch) return false;
  if (req.method !== "GET") {
    send(res, 405, { error: "需要 GET" });
    return true;
  }

  const revalidate = url.searchParams.get("revalidate") === "1";

  try {
    if (pageMatch) {
      let rawId: string;
      try {
        rawId = decodeURIComponent(pageMatch[1]!);
      } catch {
        send(res, 400, { error: "无效的页面标识" });
        return true;
      }
      if (!ID_RE.test(rawId)) {
        send(res, 400, { error: "无效的页面标识" });
        return true;
      }
      const includeTextParam = url.searchParams.get("includeText");
      if (includeTextParam !== null && includeTextParam !== "0" && includeTextParam !== "1") {
        send(res, 400, { error: "无效的 includeText 参数" });
        return true;
      }
      const includeText = includeTextParam === "1";

      const latest = await readReaderSnapshotBase(root, { revalidate });
      const resolved = resolveTargetSnapshot(root, latest, url.searchParams.get("revision"));
      if (!resolved.ok) {
        send(res, resolved.status, {
          error: resolved.error,
          ...(resolved.currentRevision ? { currentRevision: resolved.currentRevision } : {}),
        });
        return true;
      }
      const { snapshot: target, pinned } = resolved;
      const lookups = getPageLookups(target);
      const canonicalId = resolveCanonicalPageId(target.registry.pages, rawId, lookups.skippedIds);
      const page = canonicalId ? lookups.pageById.get(canonicalId) : undefined;
      if (!page) {
        send(res, 404, { error: "页面不存在或暂不可用" });
        return true;
      }

      const etag = `"${target.revision}:page:${page.id}:${includeText ? "1" : "0"}"`;
      const cacheControl = pinned ? "public, max-age=31536000, immutable" : "no-cache";
      if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
        sendNotModified(res, etag, cacheControl);
        return true;
      }

      const rawText = lookups.pageTextByFile.get(page.file) ?? "";
      const effectiveText = lookups.effectiveTextByFile.get(page.file) ?? rawText;
      const compiled = target.compiledPages[page.file];
      let packedCompiled: PackedHastNode | undefined;
      if (compiled) {
        packedCompiled = lookups.packedByFile.get(page.file);
        if (packedCompiled === undefined) {
          packedCompiled = packCompiledNode(compiled);
          lookups.packedByFile.set(page.file, packedCompiled);
        }
      }
      const diagrams = [...new Set(diagramRefs(effectiveText))]
        .filter((did) => lookups.diagramById.has(did))
        .map((did) => ({ id: did, svg: lookups.diagramById.get(did)! }));

      send(
        res,
        200,
        {
          revision: target.revision,
          id: page.id,
          file: page.file,
          ...(includeText || !compiled ? { text: rawText } : {}),
          ...(packedCompiled !== undefined ? { packedCompiled } : {}),
          sources: page.sources,
          ...(page.rawSources ? { rawSources: page.rawSources } : {}),
          relations: page.relations,
          backlinks: page.backlinks,
          diagrams,
        },
        { etag, cacheControl },
      );
      return true;
    }

    if (url.searchParams.get("full") === "1") {
      const full = await readReaderSnapshot(root, { revalidate });
      const etag = `"${full.revision}:full"`;
      if (matchesIfNoneMatch(req.headers["if-none-match"], etag, `"${full.revision}"`)) {
        sendNotModified(res, etag, "no-cache");
      } else {
        send(res, 200, full, { etag, cacheControl: "no-cache" });
      }
      return true;
    }

    const latest = await readReaderSnapshotBase(root, { revalidate });
    const view = url.searchParams.get("view");

    if (view !== null) {
      if (view !== "graph" && view !== "search-index" && view !== "search-tier0" && view !== "search-shard") {
        send(res, 400, { error: `不支持的 view 参数：${view}` });
        return true;
      }
      let bucket: string | undefined;
      if (view === "search-shard") {
        bucket = url.searchParams.get("bucket") ?? "";
        if (!BUCKET_RE.test(bucket)) {
          send(res, 400, { error: "无效的分片编号" });
          return true;
        }
      }
      const resolved = resolveTargetSnapshot(root, latest, url.searchParams.get("revision"));
      if (!resolved.ok) {
        send(res, resolved.status, {
          error: resolved.error,
          ...(resolved.currentRevision ? { currentRevision: resolved.currentRevision } : {}),
        });
        return true;
      }
      const { snapshot: target, pinned } = resolved;
      const cacheControl = pinned ? "public, max-age=31536000, immutable" : "no-cache";

      if (view === "graph") {
        const etag = `"${target.revision}:graph"`;
        if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
          sendNotModified(res, etag, cacheControl);
        } else {
          send(res, 200, getGraph(target), { etag, cacheControl });
        }
        return true;
      }
      if (view === "search-index") {
        const etag = `"${target.revision}:search-index"`;
        if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
          sendNotModified(res, etag, cacheControl);
        } else {
          send(res, 200, getSearchIndex(target), { etag, cacheControl });
        }
        return true;
      }
      if (view === "search-tier0") {
        const etag = `"${target.revision}:search-tier0"`;
        if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
          sendNotModified(res, etag, cacheControl);
        } else {
          send(res, 200, getTieredSearch(target).tier0, { etag, cacheControl });
        }
        return true;
      }
      const etag = `"${target.revision}:search-shard:${bucket!}"`;
      if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
        sendNotModified(res, etag, cacheControl);
        return true;
      }
      const shard = getTieredSearch(target).shards[bucket!];
      if (!shard) {
        send(res, 404, { error: "分片不存在" });
        return true;
      }
      send(res, 200, shard, { etag, cacheControl });
      return true;
    }

    const pagination = parsePaginationParams(url);
    if ("error" in pagination) {
      send(res, 400, { error: pagination.error });
      return true;
    }

    const lightRegistry = getLightRegistry(latest);
    if (pagination.paginated) {
      const { offset, limit } = pagination;
      const etag = `"${latest.revision}:manifest:${offset}:${limit}"`;
      if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
        sendNotModified(res, etag, "no-cache");
        return true;
      }
      send(
        res,
        200,
        {
          kind: "manifest",
          revision: latest.revision,
          registry: {
            ...lightRegistry,
            pages: lightRegistry.pages.slice(offset, offset + limit),
          },
          total: lightRegistry.pages.length,
          offset,
          limit,
          skipped: latest.skipped,
        },
        { etag, cacheControl: "no-cache" },
      );
      return true;
    }

    const etag = `"${latest.revision}:manifest"`;
    if (matchesIfNoneMatch(req.headers["if-none-match"], etag, `"${latest.revision}"`)) {
      sendNotModified(res, etag, "no-cache");
    } else {
      send(
        res,
        200,
        {
          kind: "manifest",
          revision: latest.revision,
          registry: lightRegistry,
          skipped: latest.skipped,
        },
        { etag, cacheControl: "no-cache" },
      );
    }
  } catch (error) {
    send(res, 503, { error: String(error) });
  }
  return true;
}
