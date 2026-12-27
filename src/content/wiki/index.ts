/** Build and live readers share one content snapshot, including its revision. */
import buildSnapshot, {
  buildRevision,
  loadPage,
  loadPageEvidence,
  loadSearchIndex,
  loadSearchShard,
  loadSearchTier0,
  loadWikiGraph,
} from "virtual:wiki-reader-snapshot";
import { repoSourceUrl } from "./evidence-controller";
import { findPageByName } from "./page-names";
import { syncBootstrapReaderMeta } from "./reader-bootstrap";
import { createReaderStore } from "./reader-store";
import { inlineRawSourceHref, type RegistryEntry, type RepoRef, rawSourceHref } from "./refs";
import { retrieve as retrieveIn } from "./search-core";
import {
  getSearchPagesMeta,
  preloadSearchTier0,
  registerSearchReaderBridge,
  retrieve,
  retrieveProgressive,
} from "./search-session";
import type { TieredPageMeta } from "./tiered-index";

const reader = createReaderStore(buildSnapshot, loadPage, loadSearchIndex, loadPageEvidence, loadWikiGraph, {
  loadSearchTier0,
  loadSearchShard,
});

syncBootstrapReaderMeta(reader.getState());
reader.subscribe(() => {
  syncBootstrapReaderMeta(reader.getState());
});

const getInMemoryPagesMeta = (): ReadonlyArray<TieredPageMeta> =>
  reader.getState().pages.map((p) => ({ id: p.id, type: p.type }));

registerSearchReaderBridge({
  getRevision: () => reader.getState().revision,
  getSessionEpoch: () => reader.getState().liveSyncEpoch,
  hasInMemorySearchIndex: () => reader.hasInMemorySearchIndex(),
  getInMemoryPagesMeta,
  onFallbackUsed: (loadedRevision) => {
    reader.markFallbackUsed(loadedRevision);
  },
  fallbackPreloadTier0: async () => {
    if (reader.hasInMemorySearchIndex()) return;
    const session = reader.ensureTieredSearchSession();
    if (session) {
      await session.ensureTier0();
      if (session.revision && session.revision !== reader.getState().revision) {
        reader.markFallbackUsed(session.revision);
      }
    } else {
      await reader.ensureSearchIndex();
    }
  },
  fallbackRetrieve: async (query, opts) => {
    if (reader.hasInMemorySearchIndex()) {
      const index = await reader.ensureSearchIndex();
      const hits = retrieveIn(query, index, opts);
      opts?.onTier0?.({ hits, isComplete: true, pagesMeta: getInMemoryPagesMeta() });
      return hits;
    }
    const session = reader.ensureTieredSearchSession();
    if (session) {
      const hits = await session.retrieveProgressive(query, opts);
      if (session.revision && session.revision !== reader.getState().revision) {
        reader.markFallbackUsed(session.revision);
      }
      return hits;
    }
    const index = await reader.ensureSearchIndex();
    const hits = retrieveIn(query, index, opts);
    opts?.onTier0?.({ hits, isComplete: true, pagesMeta: getInMemoryPagesMeta() });
    return hits;
  },
});

export { buildRevision };
export const ensurePage = reader.ensurePage;
export const ensurePageEvidence = reader.ensurePageEvidence;
export const ensureWikiGraph = reader.ensureWikiGraph;
export const getLoadedPageRevisions = reader.getLoadedPageRevisions;
export const getPageEvidence = reader.getPageEvidence;
export const getWikiGraph = reader.getWikiGraph;
export const getReaderState = reader.getState;
export const markFallbackUsed = reader.markFallbackUsed;
export const resolvePageId = reader.resolvePageId;
export const subscribeReader = reader.subscribe;
export const installReaderSnapshot = reader.install;
export const refreshReaderSnapshot = reader.refresh;
export const getPage = reader.getPage;
export type {
  DiagramEvidenceGroup,
  DiagramPinEvidence,
  EvidenceEntry,
  EvidenceLine,
  EvidenceTarget,
  EvidenceViewState,
  ReaderPageEvidence,
} from "./evidence-controller";
export { createEvidenceViewController, resolveActiveEvidence } from "./evidence-controller";
export type { WikiPage } from "./reader-store";
export type { ReaderGraph, WikiGraphEdge } from "./refs";
export { resolveCanonicalPageId } from "./refs";
export type { ProgressiveRetrieveOptions } from "./search-worker-client";
export type { TieredPageMeta, TieredProgressiveSnapshot } from "./tiered-index";

export function listPages(): RegistryEntry[] {
  return [...reader.getState().pages];
}

/** id / title / aliases 三者任一命中即可，忽略大小写与首尾空白。 */
export function findByAlias(text: string): RegistryEntry | undefined {
  return findPageByName(reader.getState().pages, text);
}

export function pageHref(id: string): string {
  return `#/wiki/${id}`;
}

/** `repo@commit:path#L起-L止` → GitHub blob 链接；未知仓库返回 null。 */
export function sourceUrl(ref: RepoRef): string | null {
  return repoSourceUrl(ref);
}

/**
 * 正文里的相对 markdown 链接改写成 hash 路由，`#锚点` 跟着带过去（锚点规则见 anchors.ts）。
 * 站点是 hash 路由，页内的裸 `#锚点` 会被当成路径；传了当前页 id 就挂到当前页上。
 * 外链、站内路由与绝对路径原样返回。
 */
export function rewriteRelativeLink(href: string, currentId?: string): string {
  if (href.startsWith("raw:")) return inlineRawSourceHref(href) ?? "";
  if (/^[a-z]+:/i.test(href) || href.startsWith("#/") || href.startsWith("/")) return href;
  if (href.startsWith("#")) return currentId ? `${pageHref(currentId)}${href}` : href;
  const cut = href.indexOf("#");
  const path = cut < 0 ? href : href.slice(0, cut);
  const fragment = cut < 0 ? "" : href.slice(cut);
  const rawMatch = /(?:^|\/)raw\/(sha256-[a-f0-9]{64}\.md)$/.exec(path);
  if (rawMatch) {
    const mapped = rawSourceHref(`raw:${rawMatch[1]}${fragment || "#L1"}`);
    if (mapped) return mapped;
  }
  if (!path.endsWith(".md")) return href;
  const file = path.slice(path.lastIndexOf("/") + 1, -".md".length);
  return `${pageHref(file)}${fragment}`;
}

// ---------- 检索（AC10 的单一入口，由轻量 search-session.ts 统一承载）----------
export { getSearchPagesMeta, preloadSearchTier0, retrieve, retrieveProgressive };

/**
 * `#/wiki/x#frag` → `/wiki/x#frag`：react-router `<Link to>` 要的是路由路径，不带 hash 路由的 `#`。
 * 不是站内路由（外链、纯页内锚点）就返回 null，调用方照常渲染原生 <a>。
 */
export function routePathOf(href: string): string | null {
  return href.startsWith("#/") ? href.slice(1) : null;
}

export type { Hit } from "./search-core";
