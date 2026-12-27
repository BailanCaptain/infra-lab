import type { ReaderPageEvidence } from "./evidence-controller";
import { unpackCompiledNode } from "./hast-pack";
import { deriveParamDisplayTitle, pageDisplayTitle } from "./param-display";
import {
  validateReaderGraph,
  validateReaderManifest,
  validateReaderPage,
  validateReaderPageEvidence,
  validateReaderSnapshot,
} from "./reader-validate";
import {
  type CompiledNode,
  extractReaderGraph,
  type ReaderGraph,
  type ReaderPage,
  type RegistryEntry,
  type SkippedPage,
} from "./refs";
import type { ReaderSearchIndex } from "./schema";
import { deserializeSearchIndex, type Index, validateSearchIndexEnvelope } from "./search-core";
import { createTieredIndexSession, type TieredIndexSession } from "./tiered-index";

export type ReaderRegistryEntry = RegistryEntry & { readonly hasSources?: boolean | undefined };

export interface ReaderStoreSearchLoaders {
  readonly loadSearchTier0?: ((revision: string) => Promise<unknown>) | undefined;
  readonly loadSearchShard?: ((bucketHex: string, revision: string) => Promise<unknown>) | undefined;
}

export interface WikiPage {
  fm: RegistryEntry;
  body: string;
  compiled?: CompiledNode | undefined;
}

function stripFrontmatter(text: string): string {
  if (!text.startsWith("---")) return text.trim();
  const end = text.indexOf("\n---", 3);
  if (end < 0) return text.trim();
  const after = text.indexOf("\n", end + 1);
  return after < 0 ? "" : text.slice(after + 1).trim();
}

/** 给写手看：哪些页没进快照、为什么。读者在页面上只看到「该页暂不可用」。 */
function warnSkipped(skipped: SkippedPage[]): void {
  if (!skipped.length) return;
  const lines = skipped.map((p) => `- ${p.file}：${p.reason}`);
  console.warn(`[wiki] 跳过 ${skipped.length} 个不合法的页，其余照常显示：\n${lines.join("\n")}`);
}

function sameDirectoryEntry(a: ReaderRegistryEntry, b: ReaderRegistryEntry): boolean {
  if (a === b) return true;
  if (
    a.id !== b.id ||
    a.file !== b.file ||
    a.title !== b.title ||
    a.displayTitle !== b.displayTitle ||
    a.shortTitle !== b.shortTitle ||
    a.type !== b.type ||
    a.origin !== b.origin ||
    a.order !== b.order ||
    a.toc?.part !== b.toc?.part ||
    a.toc?.section !== b.toc?.section
  ) {
    return false;
  }
  if (a.aliases.length !== b.aliases.length) return false;
  for (let i = 0; i < a.aliases.length; i++) {
    if (a.aliases[i] !== b.aliases[i]) return false;
  }
  const aLegacy = a.legacyIds ?? [];
  const bLegacy = b.legacyIds ?? [];
  if (aLegacy.length !== bLegacy.length) return false;
  for (let i = 0; i < aLegacy.length; i++) {
    if (aLegacy[i] !== bLegacy[i]) return false;
  }
  return true;
}

function sameDirectoryList(
  prev: readonly ReaderRegistryEntry[],
  next: readonly ReaderRegistryEntry[],
): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (!sameDirectoryEntry(prev[i]!, next[i]!)) return false;
  }
  return true;
}

/** Atomic reader state, including its identity. It survives SPA route remounts. */
export function createReaderStore(
  initial: unknown,
  loadPage?: (id: string, revision?: string) => Promise<unknown>,
  loadSearchIndex?: (revision?: string) => Promise<unknown>,
  loadPageEvidence?: (id: string, revision: string) => Promise<unknown>,
  loadWikiGraph?: (revision?: string) => Promise<unknown>,
  searchLoaders?: ReaderStoreSearchLoaders,
) {
  const prepare = (input: unknown, mode: "build" | "local", lazy = false) => {
    const parsedManifest = lazy ? validateReaderManifest(input) : undefined;
    const snapshot = parsedManifest
      ? {
          ...parsedManifest,
          pageTexts: [],
          diagrams: parsedManifest.diagrams ?? [],
          searchIndex: undefined as ReaderSearchIndex | undefined,
        }
      : validateReaderSnapshot(input);
    const texts = new Map(snapshot.pageTexts.map((p) => [p.file, p]));
    const normalizedPages: ReaderRegistryEntry[] = snapshot.registry.pages.map((p) => {
      if (p.displayTitle) return p;
      const raw = texts.get(p.file)?.text;
      if (!raw) return p;
      const derived = deriveParamDisplayTitle(p, raw);
      return derived !== p.title ? { ...p, displayTitle: derived } : p;
    });
    const pages: ReaderRegistryEntry[] = [...normalizedPages].sort((a, b) =>
      pageDisplayTitle(a).localeCompare(pageDisplayTitle(b), "en"),
    );
    const skippedSet = new Set(snapshot.skipped.map((p) => p.id));
    const canonicalIdByRouteId = new Map<string, string>();
    for (const p of pages) {
      canonicalIdByRouteId.set(p.id, p.id);
      for (const legacyId of p.legacyIds ?? []) {
        if (!skippedSet.has(legacyId)) canonicalIdByRouteId.set(legacyId, p.id);
      }
    }
    return {
      state: {
        revision: snapshot.revision,
        mode,
        liveSyncEpoch: 0,
        pages,
        /** Shallow-stabilized directory projection: preserves ref across per-page relations/sources/backlinks hydration. */
        directoryPages: pages as readonly ReaderRegistryEntry[],
        // 图跟着同一份快照走：读者看到的画面和页面正文一定是同一个 revision
        diagrams: new Map(snapshot.diagrams.map((d) => [d.id, d.svg])),
        /** 被跳过的坏页 id：路由到这里显示「暂不可用」，而不是「还没有这一页」 */
        skipped: skippedSet as ReadonlySet<string>,
      },
      skipped: snapshot.skipped,
      lazy,
      hadFallbackLoad: false,
      basePagesById: new Map<string, ReaderRegistryEntry>(pages.map((p) => [p.id, p])),
      serializedIndex: snapshot.searchIndex,
      index: undefined as Index | undefined,
      tieredSession: undefined as TieredIndexSession | undefined,
      graph: lazy ? (undefined as ReaderGraph | undefined) : extractReaderGraph(snapshot.revision, pages),
      canonicalIdByRouteId,
      evidenceById: new Map<string, ReaderPageEvidence>(),
      prefetchedPages: new Map<string, ReaderPage>(),
      byIdRevision: new Map<string, string>(
        pages.filter((p) => texts.has(p.file)).map((p) => [p.id, snapshot.revision]),
      ),
      byId: new Map(
        pages
          .filter((p) => texts.has(p.file))
          .map((p) => [
            p.id,
            { fm: p, body: stripFrontmatter(texts.get(p.file)!.text), compiled: texts.get(p.file)!.compiled },
          ]),
      ),
    };
  };
  let current = prepare(initial, "build", !!loadPage);
  const buildRevision = current.state.revision;
  const isAcceptableLoadedRevision = (loadedRev: string, expectedRev: string): boolean =>
    loadedRev === expectedRev ||
    (expectedRev !== buildRevision && current.state.mode === "local" && loadedRev === buildRevision);
  warnSkipped(current.skipped);
  let generation = 0;
  let loadGeneration = 0;
  let liveSyncSeq = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const pending = new Map<string, Promise<void>>();
  const pendingPrefetch = new Map<string, Promise<ReaderPage | undefined>>();
  const pendingEvidence = new Map<string, Promise<ReaderPageEvidence>>();
  let pendingIndex: { revision: string; task: Promise<Index> } | undefined;
  let pendingGraph: { revision: string; syncSeq: number; task: Promise<ReaderGraph> } | undefined;
  const evictFallbackEntriesForCurrentRevision = (): boolean => {
    const rev = current.state.revision;
    let evicted = false;
    const evictedIds = new Set<string>();
    for (const [id, loadedRev] of [...current.byIdRevision.entries()]) {
      if (loadedRev !== rev) {
        evictedIds.add(id);
        current.byId.delete(id);
        current.byIdRevision.delete(id);
        evicted = true;
      }
    }
    if (evictedIds.size > 0) {
      const nextPages = current.state.pages.map((p) =>
        evictedIds.has(p.id) ? (current.basePagesById.get(p.id) ?? p) : p,
      );
      const nextDirectoryPages = sameDirectoryList(current.state.directoryPages, nextPages)
        ? current.state.directoryPages
        : nextPages;
      current.state = {
        ...current.state,
        pages: nextPages,
        directoryPages: nextDirectoryPages,
      };
    }
    for (const [id, prefetched] of [...current.prefetchedPages.entries()]) {
      if (prefetched.revision !== rev) {
        current.prefetchedPages.delete(id);
        evicted = true;
      }
    }
    for (const [id, ev] of [...current.evidenceById.entries()]) {
      if (ev.revision !== rev) {
        current.evidenceById.delete(id);
        evicted = true;
      }
    }
    if (current.graph && current.graph.revision !== rev) {
      current.graph = undefined;
      evicted = true;
    }
    if (current.serializedIndex && current.serializedIndex.revision !== rev) {
      current.serializedIndex = undefined;
      current.index = undefined;
      evicted = true;
    }
    if (current.tieredSession && current.tieredSession.revision !== rev) {
      current.tieredSession = undefined;
      evicted = true;
    }
    if (evicted || current.hadFallbackLoad) {
      loadGeneration++;
      pending.clear();
      pendingPrefetch.clear();
      pendingEvidence.clear();
      pendingIndex = undefined;
      pendingGraph = undefined;
      current.hadFallbackLoad = false;
      return true;
    }
    return false;
  };
  const install = (input: unknown) => {
    const isLiveManifest =
      typeof input === "object" &&
      input !== null &&
      !Array.isArray(input) &&
      (input as Record<string, unknown>).kind === "manifest";
    const next = prepare(input, "local", isLiveManifest);
    generation++;
    liveSyncSeq++;
    if (next.state.revision === current.state.revision) {
      const evictedFallback = evictFallbackEntriesForCurrentRevision();
      for (const p of next.state.pages) {
        current.basePagesById.set(p.id, p);
      }
      if (!current.serializedIndex && next.serializedIndex) {
        current.serializedIndex = next.serializedIndex;
      }
      if (!current.graph && next.graph) {
        current.graph = next.graph;
      }
      let diagrams = current.state.diagrams;
      let diagramsChanged = false;
      let pages = current.state.pages;
      let pagesChanged = false;
      if (
        next.state.pages.length === current.state.pages.length &&
        next.state.pages.some(
          (p, i) =>
            p.displayTitle !== current.state.pages[i]?.displayTitle ||
            (p.hasSources !== undefined && p.hasSources !== current.state.pages[i]?.hasSources),
        )
      ) {
        pages = next.state.pages.map((p, i) => {
          const prev = current.state.pages[i];
          if (!prev) return p;
          return current.byId.has(p.id)
            ? prev
            : { ...prev, ...p, sources: prev.sources.length ? prev.sources : p.sources };
        });
        pagesChanged = true;
      }
      if (!next.lazy && current.lazy) {
        pages = next.state.pages;
        pagesChanged = true;
        for (const [id, page] of next.byId) {
          const existing = current.byId.get(id);
          if (!existing) {
            current.byId.set(id, page);
            current.byIdRevision.set(id, next.state.revision);
          } else {
            current.byId.set(id, {
              fm: page.fm,
              body: existing.body || page.body,
              compiled: existing.compiled ?? page.compiled,
            });
            current.byIdRevision.set(id, next.state.revision);
          }
        }
        if (next.state.diagrams.size > 0) {
          const merged = new Map(current.state.diagrams);
          for (const [id, svg] of next.state.diagrams) {
            if (merged.get(id) !== svg) {
              merged.set(id, svg);
              diagramsChanged = true;
            }
          }
          if (diagramsChanged) diagrams = merged;
        }
        current.lazy = false;
      }
      const nextEpoch = evictedFallback ? current.state.liveSyncEpoch + 1 : current.state.liveSyncEpoch;
      // A successful live check changes the status, not the article's identity.
      if (current.state.mode !== "local" || diagramsChanged || pagesChanged || evictedFallback) {
        const nextDirectoryPages =
          pagesChanged && !sameDirectoryList(current.state.directoryPages, pages)
            ? pages
            : current.state.directoryPages;
        current.state = {
          ...current.state,
          mode: "local",
          liveSyncEpoch: nextEpoch,
          pages,
          directoryPages: nextDirectoryPages,
          diagrams,
        };
        notify();
      }
      return;
    }
    const prevEpoch = current.state.liveSyncEpoch;
    loadGeneration++;
    pending.clear();
    pendingPrefetch.clear();
    pendingEvidence.clear();
    pendingIndex = undefined;
    pendingGraph = undefined;
    current = next;
    current.state = { ...current.state, liveSyncEpoch: prevEpoch + 1 };
    warnSkipped(next.skipped);
    notify();
  };
  const commitLoadedPage = (
    canonicalId: string,
    revision: string,
    fallbackFm: ReaderRegistryEntry,
    page: ReaderPage,
  ) => {
    if (current.state.revision !== revision || current.byId.has(canonicalId)) return;
    const latestFm = current.state.pages.find((p) => p.id === canonicalId) ?? fallbackFm;
    if (!isAcceptableLoadedRevision(page.revision, revision) || page.file !== latestFm.file) {
      throw new Error("正文版本与目录不一致，请刷新知识库。");
    }
    const compiled =
      page.compiled ??
      (page.packedCompiled !== undefined ? unpackCompiledNode(page.packedCompiled) : undefined);
    const rawSources = page.rawSources ?? latestFm.rawSources;
    const legacyAnchors = page.legacyAnchors ?? latestFm.legacyAnchors;
    const { hasSources: _manifestHasSources, ...baseFm } = latestFm;
    let hydratedFm: RegistryEntry = {
      ...baseFm,
      sources: page.sources ?? baseFm.sources,
      relations: page.relations ?? baseFm.relations,
      backlinks: page.backlinks ?? baseFm.backlinks,
      ...(legacyAnchors !== undefined ? { legacyAnchors } : {}),
      ...(rawSources !== undefined ? { rawSources } : {}),
    };
    if (!hydratedFm.displayTitle && page.text) {
      const derived = deriveParamDisplayTitle(hydratedFm, page.text);
      if (derived !== hydratedFm.title) {
        hydratedFm = { ...hydratedFm, displayTitle: derived };
      }
    }
    const body = page.text ? stripFrontmatter(page.text) : "";
    if (page.revision !== revision) {
      current.hadFallbackLoad = true;
    }
    current.byId.set(canonicalId, { fm: hydratedFm, body, compiled });
    current.byIdRevision.set(canonicalId, page.revision);
    current.prefetchedPages.delete(canonicalId);
    const nextPages = current.state.pages.map((p) => (p.id === canonicalId ? hydratedFm : p));
    const dirChanged = !sameDirectoryEntry(latestFm, hydratedFm);
    const nextDirectoryPages = dirChanged ? nextPages : current.state.directoryPages;
    const hasDiagramDiff = page.diagrams.some((d) => current.state.diagrams.get(d.id) !== d.svg);
    const nextDiagrams = hasDiagramDiff
      ? new Map([...current.state.diagrams, ...page.diagrams.map((d) => [d.id, d.svg] as const)])
      : current.state.diagrams;
    current.state = {
      ...current.state,
      pages: nextPages,
      directoryPages: nextDirectoryPages,
      diagrams: nextDiagrams,
    };
    notify();
  };

  const fetchParsedPage = (
    canonicalId: string,
    revision: string,
    fallbackFm: ReaderRegistryEntry,
  ): Promise<ReaderPage | undefined> => {
    const cached = current.prefetchedPages.get(canonicalId);
    if (cached) return Promise.resolve(cached);
    const capturedGen = loadGeneration;
    const capturedSyncSeq = liveSyncSeq;
    const key = `${capturedGen}/${capturedSyncSeq}/${revision}/${canonicalId}`;
    const existing = pendingPrefetch.get(key);
    if (existing) return existing;
    const task = loadPage!(canonicalId, revision)
      .then(async (input): Promise<ReaderPage | undefined> => {
        if (
          capturedGen !== loadGeneration ||
          current.state.revision !== revision ||
          current.byId.has(canonicalId)
        )
          return undefined;
        // Cold static build chunks stay Zod-free; live HTTP /api/wiki/* responses run canonical Zod dynamically.
        const useRemoteZod = current.state.mode === "local" || revision !== buildRevision;
        const parsed: ReaderPage = useRemoteZod
          ? (await import("./schema")).readerPageSchema.parse(input)
          : validateReaderPage(input);
        if (
          capturedGen !== loadGeneration ||
          current.state.revision !== revision ||
          current.byId.has(canonicalId)
        )
          return undefined;
        const latestFm = current.state.pages.find((p) => p.id === canonicalId) ?? fallbackFm;
        if (!isAcceptableLoadedRevision(parsed.revision, revision) || parsed.file !== latestFm.file) {
          throw new Error("正文版本与目录不一致，请刷新知识库。");
        }
        if (parsed.revision !== revision && capturedSyncSeq !== liveSyncSeq) {
          return fetchParsedPage(canonicalId, revision, latestFm);
        }
        if (parsed.revision !== revision) {
          current.hadFallbackLoad = true;
        }
        current.prefetchedPages.set(canonicalId, parsed);
        return parsed;
      })
      .finally(() => pendingPrefetch.delete(key));
    pendingPrefetch.set(key, task);
    return task;
  };

  const ensurePage = (id: string, opts?: { readonly silent?: boolean }): Promise<void> => {
    const canonicalId = current.canonicalIdByRouteId.get(id);
    if (!canonicalId || current.byId.has(canonicalId) || !loadPage) return Promise.resolve();
    const fm = current.state.pages.find((p) => p.id === canonicalId);
    if (!fm) return Promise.resolve();
    const revision = current.state.revision;
    if (opts?.silent) {
      if (current.prefetchedPages.has(canonicalId)) return Promise.resolve();
      return fetchParsedPage(canonicalId, revision, fm).then(() => {});
    }
    const prefetched = current.prefetchedPages.get(canonicalId);
    if (prefetched) {
      try {
        commitLoadedPage(canonicalId, revision, fm, prefetched);
        return Promise.resolve();
      } catch (error) {
        current.prefetchedPages.delete(canonicalId);
        return Promise.reject(error);
      }
    }
    const capturedGen = loadGeneration;
    const capturedSyncSeq = liveSyncSeq;
    const key = `${capturedGen}/${capturedSyncSeq}/${revision}/${canonicalId}`;
    const existing = pending.get(key);
    if (existing) return existing;
    const task = fetchParsedPage(canonicalId, revision, fm)
      .then((parsed) => {
        if (!parsed || capturedGen !== loadGeneration) return;
        commitLoadedPage(canonicalId, revision, fm, parsed);
      })
      .finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  };
  const ensureSearchIndex = (): Promise<Index> => {
    if (current.index) return Promise.resolve(current.index);
    if (current.serializedIndex) {
      current.index = deserializeSearchIndex(current.serializedIndex);
      return Promise.resolve(current.index);
    }
    if (!loadSearchIndex) {
      return Promise.reject(new Error("当前构建快照缺少预编译检索索引，请重新构建或连接最新问答服务。"));
    }
    const revision = current.state.revision;
    if (pendingIndex?.revision === revision) return pendingIndex.task;
    const task = loadSearchIndex(revision)
      .then(
        (input): Promise<Index> | Index => {
          if (current.state.revision !== revision) return ensureSearchIndex();
          const parsed = validateSearchIndexEnvelope(input);
          if (parsed.revision !== revision) {
            throw new Error("检索索引版本与目录不一致，请刷新知识库。");
          }
          const built = deserializeSearchIndex(parsed);
          current.serializedIndex = parsed;
          current.index = built;
          return built;
        },
        (error) => {
          if (current.state.revision !== revision) return ensureSearchIndex();
          throw error;
        },
      )
      .finally(() => {
        if (pendingIndex?.task === task) pendingIndex = undefined;
      });
    pendingIndex = { revision, task };
    return task;
  };
  const hasInMemorySearchIndex = (rev?: string): boolean => {
    const targetRev = rev ?? current.state.revision;
    return (
      current.state.revision === targetRev &&
      (current.index !== undefined || current.serializedIndex !== undefined)
    );
  };
  const ensureTieredSearchSession = (): TieredIndexSession | null => {
    if (!searchLoaders?.loadSearchTier0 || !searchLoaders?.loadSearchShard) return null;
    if (current.tieredSession && current.tieredSession.revision === current.state.revision) {
      return current.tieredSession;
    }
    const revision = current.state.revision;
    const loadTier0 = searchLoaders.loadSearchTier0;
    const loadShard = searchLoaders.loadSearchShard;
    const session = createTieredIndexSession({
      expectedRevision: revision,
      fallbackRevision:
        revision !== buildRevision && current.state.mode === "local" ? buildRevision : undefined,
      loadTier0: () => loadTier0(revision),
      loadShard: (bucketHex) => loadShard(bucketHex, session.revision ?? revision),
    });
    current.tieredSession = session;
    return session;
  };
  const ensurePageEvidence = (id: string): Promise<ReaderPageEvidence> => {
    const canonicalId = current.canonicalIdByRouteId.get(id);
    if (!canonicalId) return Promise.reject(new Error("未找到对应知识库页面。"));
    const revision = current.state.revision;
    const initialExpectedRev = current.byIdRevision.get(canonicalId) ?? revision;
    const cached = current.evidenceById.get(canonicalId);
    if (cached && cached.revision === initialExpectedRev) return Promise.resolve(cached);
    if (!loadPageEvidence) return Promise.reject(new Error("当前环境未配置证据读取入口。"));
    const capturedGen = loadGeneration;
    const capturedSyncSeq = liveSyncSeq;
    const key = `${capturedGen}/${capturedSyncSeq}/${initialExpectedRev}/${canonicalId}`;
    const existing = pendingEvidence.get(key);
    if (existing) return existing;
    const task = loadPageEvidence(canonicalId, initialExpectedRev)
      .then(
        async (input): Promise<ReaderPageEvidence> => {
          if (capturedGen !== loadGeneration || current.state.revision !== revision)
            return ensurePageEvidence(canonicalId);
          // Validate live HTTP /api/wiki/evidence payloads with canonical Zod; static build stays Zod-free.
          const useRemoteZod = current.state.mode === "local" || initialExpectedRev !== buildRevision;
          const parsed: ReaderPageEvidence = useRemoteZod
            ? (await import("./evidence-schema")).readerPageEvidenceSchema.parse(input)
            : validateReaderPageEvidence(input);
          if (capturedGen !== loadGeneration || current.state.revision !== revision)
            return ensurePageEvidence(canonicalId);
          if (parsed.revision !== revision && capturedSyncSeq !== liveSyncSeq) {
            return ensurePageEvidence(canonicalId);
          }
          const expectedEvidenceRev = current.byIdRevision.get(canonicalId) ?? revision;
          if (parsed.revision !== expectedEvidenceRev || parsed.pageId !== canonicalId) {
            throw new Error("证据版本与当前页面不一致，请刷新知识库。");
          }
          if (parsed.revision !== revision) {
            current.hadFallbackLoad = true;
          }
          current.evidenceById.set(canonicalId, parsed);
          notify();
          return parsed;
        },
        (error) => {
          if (capturedGen !== loadGeneration || current.state.revision !== revision)
            return ensurePageEvidence(canonicalId);
          throw error;
        },
      )
      .finally(() => pendingEvidence.delete(key));
    pendingEvidence.set(key, task);
    return task;
  };
  const ensureWikiGraph = (): Promise<ReaderGraph> => {
    if (current.graph) return Promise.resolve(current.graph);
    if (!loadWikiGraph) {
      return Promise.reject(new Error("当前构建快照缺少知识图谱数据，请重新构建或连接最新问答服务。"));
    }
    const revision = current.state.revision;
    const capturedGen = loadGeneration;
    const capturedSyncSeq = liveSyncSeq;
    if (pendingGraph?.revision === revision && pendingGraph.syncSeq === capturedSyncSeq) {
      return pendingGraph.task;
    }
    const task = loadWikiGraph(revision)
      .then(
        async (input): Promise<ReaderGraph> => {
          if (capturedGen !== loadGeneration || current.state.revision !== revision) return ensureWikiGraph();
          const useRemoteZod = current.state.mode === "local" || revision !== buildRevision;
          const parsed: ReaderGraph = useRemoteZod
            ? (await import("./schema")).readerGraphSchema.parse(input)
            : validateReaderGraph(input);
          if (capturedGen !== loadGeneration || current.state.revision !== revision) return ensureWikiGraph();
          if (!isAcceptableLoadedRevision(parsed.revision, revision)) {
            throw new Error("知识图谱版本与目录不一致，请刷新知识库。");
          }
          if (parsed.revision !== revision && capturedSyncSeq !== liveSyncSeq) {
            if (pendingGraph?.task === task) pendingGraph = undefined;
            return ensureWikiGraph();
          }
          if (parsed.revision !== revision) {
            current.hadFallbackLoad = true;
          }
          current.graph = parsed;
          notify();
          return parsed;
        },
        (error) => {
          if (capturedGen !== loadGeneration || current.state.revision !== revision) return ensureWikiGraph();
          throw error;
        },
      )
      .finally(() => {
        if (pendingGraph?.task === task) pendingGraph = undefined;
      });
    pendingGraph = { revision, syncSeq: capturedSyncSeq, task };
    return task;
  };
  return {
    getState: () => current.state,
    getWikiGraph: (): ReaderGraph | undefined => current.graph,
    getLoadedPageRevisions: (): ReadonlyMap<string, string> => current.byIdRevision,
    markFallbackUsed: (loadedRevision?: string): void => {
      if (!loadedRevision || loadedRevision !== current.state.revision) {
        current.hadFallbackLoad = true;
      }
    },
    resolvePageId: (id: string): string | undefined => current.canonicalIdByRouteId.get(id),
    getPage: (id: string): WikiPage | undefined => {
      const canonicalId = current.canonicalIdByRouteId.get(id);
      return canonicalId ? current.byId.get(canonicalId) : undefined;
    },
    getPageEvidence: (id: string): ReaderPageEvidence | undefined => {
      const canonicalId = current.canonicalIdByRouteId.get(id);
      return canonicalId ? current.evidenceById.get(canonicalId) : undefined;
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    install,
    ensurePage,
    ensureSearchIndex,
    hasInMemorySearchIndex,
    ensureTieredSearchSession,
    ensurePageEvidence,
    ensureWikiGraph,
    async refresh(load: () => Promise<unknown>, signal?: AbortSignal): Promise<boolean> {
      if (signal?.aborted) return false;
      const request = ++generation;
      const active = () => request === generation && !signal?.aborted;
      try {
        const snapshot = await load();
        if (!active()) return false;
        if (snapshot === null) {
          liveSyncSeq++;
          const evictedFallback = evictFallbackEntriesForCurrentRevision();
          const nextEpoch = evictedFallback ? current.state.liveSyncEpoch + 1 : current.state.liveSyncEpoch;
          if (current.state.mode !== "local" || evictedFallback) {
            current.state = { ...current.state, mode: "local", liveSyncEpoch: nextEpoch };
            notify();
          }
        } else {
          // Live HTTP `/api/wiki/pages` snapshots & manifests ALWAYS run canonical Zod parsing
          // (even when `revision === buildRevision`), while cold static builds remain 0 B Zod.
          const isLiveManifest =
            typeof snapshot === "object" &&
            snapshot !== null &&
            !Array.isArray(snapshot) &&
            (snapshot as Record<string, unknown>).kind === "manifest";
          const { readerManifestSchema, readerSnapshotSchema } = await import("./schema");
          if (!active()) return false;
          const validated = isLiveManifest
            ? readerManifestSchema.parse(snapshot)
            : readerSnapshotSchema.parse(snapshot);
          install(validated);
        }
        return true;
      } catch (error) {
        if (!active()) return false;
        throw error;
      }
    },
  };
}
