import { describe, expect, it, vi } from "vitest";
import { packCompiledNode } from "./hast-pack";
import { createReaderStore } from "./reader-store";
import { buildIndex, retrieve, serializeSearchIndex } from "./retrieve";
import type { CompiledNode } from "./schema";
import { encodeTieredSearchIndex } from "./tiered-index";

function snapshot(version: string) {
  const revision = version.repeat(64);
  const page = {
    id: "a",
    title: version,
    type: "source" as const,
    summary: version,
    file: "sources/a.md",
    sources: ["https://example.com/"],
    evidence: "I" as const,
    updated: "2026-09-15",
  };
  return {
    revision,
    registry: {
      version: 1 as const,
      pages: [page],
    },
    pageTexts: [{ file: "sources/a.md", text: `---\nid: a\n---\n${version}` }],
    searchIndex: serializeSearchIndex(
      buildIndex([{ ...page, aliases: [], chapters: [], relations: [], related: [], text: version }]),
      revision,
    ),
  };
}

describe("reader snapshot state", () => {
  it("a not-modified response preserves loaded pages while marking the build as current", async () => {
    const store = createReaderStore(snapshot("a"));
    const article = store.getPage("a");
    await store.refresh(async () => null);
    expect(store.getState().mode).toBe("local");
    expect(store.getPage("a")).toBe(article);
    expect(() => store.install(null)).toThrow();
  });
  it("unchanged refreshes preserve article and diagram identity", async () => {
    const store = createReaderStore(snapshot("a"));
    const article = store.getPage("a");
    const diagrams = store.getState().diagrams;
    await store.refresh(async () => snapshot("a"));
    expect(store.getPage("a")).toBe(article);
    expect(store.getState().diagrams).toBe(diagrams);
  });

  it("loads only the requested page once and refuses an old in-flight page after publication", async () => {
    const full = snapshot("a");
    let resolve!: (value: unknown) => void;
    const load = vi.fn(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const store = createReaderStore({ revision: full.revision, registry: full.registry }, load);
    expect(store.getPage("a")).toBeUndefined();
    const first = store.ensurePage("a");
    const second = store.ensurePage("a");
    expect(load).toHaveBeenCalledTimes(1);
    store.install(snapshot("b"));
    resolve({ revision: full.revision, ...full.pageTexts[0], diagrams: [] });
    await Promise.all([first, second]);
    expect(store.getPage("a")?.body).toBe("b");
  });

  it("validates lazy page identity, retries failures and installs its diagrams together", async () => {
    const full = snapshot("a");
    const load = vi
      .fn()
      .mockResolvedValueOnce({ revision: "b".repeat(64), ...full.pageTexts[0], diagrams: [] })
      .mockResolvedValueOnce({
        revision: full.revision,
        ...full.pageTexts[0],
        diagrams: [{ id: "figure", svg: "<svg/>" }],
      });
    const store = createReaderStore({ revision: full.revision, registry: full.registry }, load);
    await expect(store.ensurePage("a")).rejects.toThrow("版本");
    await store.ensurePage("a");
    expect(store.getPage("a")?.body).toBe("a");
    expect(store.getState().diagrams.get("figure")).toBe("<svg/>");
    await store.ensurePage("a");
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("keeps the build revision, then replaces body, metadata and revision together", () => {
    const store = createReaderStore(snapshot("a"));
    expect(store.getState()).toMatchObject({ revision: "a".repeat(64), mode: "build" });
    const seen: string[] = [];
    store.subscribe(() => seen.push(`${store.getState().revision}:${store.getPage("a")?.body}`));
    store.install(snapshot("b"));
    expect(seen).toEqual([`${"b".repeat(64)}:b`]);
    expect(store.getPage("a")?.fm.title).toBe("b");
    expect(store.getState().mode).toBe("local");
  });

  it("rejects incomplete or duplicate payloads without changing any reader state", () => {
    const store = createReaderStore(snapshot("a"));
    const initial = store.getState();
    const invalid = [
      { ...snapshot("b"), revision: undefined },
      { ...snapshot("b"), revision: "invalid" },
      { ...snapshot("b"), searchIndex: undefined },
      { ...snapshot("b"), pageTexts: [] },
      { ...snapshot("b"), pageTexts: [...snapshot("b").pageTexts, ...snapshot("b").pageTexts] },
      {
        ...snapshot("b"),
        registry: { version: 1, pages: [...snapshot("b").registry.pages, ...snapshot("b").registry.pages] },
      },
    ];
    for (const input of invalid) {
      expect(() => store.install(input)).toThrow();
      expect(store.getState()).toBe(initial);
      expect(store.getPage("a")?.body).toBe("a");
    }
  });

  it("late responses cannot overwrite a newer snapshot or its failure state", async () => {
    const store = createReaderStore(snapshot("a"));
    let resolveOld!: (value: unknown) => void;
    const old = store.refresh(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    expect(await store.refresh(async () => snapshot("c"))).toBe(true);
    resolveOld(snapshot("b"));
    expect(await old).toBe(false);
    expect(store.getPage("a")?.body).toBe("c");
    let rejectOld!: (error: Error) => void;
    const failed = store.refresh(
      () =>
        new Promise((_, reject) => {
          rejectOld = reject;
        }),
    );
    await store.refresh(async () => snapshot("d"));
    rejectOld(new Error("stale network failure"));
    expect(await failed).toBe(false);
    await expect(
      store.refresh(async () => {
        throw new Error("offline");
      }),
    ).rejects.toThrow("offline");
    expect(store.getState().revision).toBe("d".repeat(64));
  });

  it("an unmounted request cannot install its result", async () => {
    const store = createReaderStore(snapshot("a"));
    const controller = new AbortController();
    const result = store.refresh(async () => {
      controller.abort();
      return snapshot("b");
    }, controller.signal);
    expect(await result).toBe(false);
    expect(store.getState().mode).toBe("build");
  });

  it("skipped pages stay out of the list, are known as unavailable, and their reasons go to console only", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const skipped = [{ id: "bad", file: "concepts/bad.md", reason: "[schema] summary: Required" }];
      const store = createReaderStore({ ...snapshot("a"), skipped });
      expect(store.getState().pages.map((p) => p.id)).toEqual(["a"]);
      expect(store.getPage("a")?.body).toBe("a");
      expect(store.getPage("bad")).toBeUndefined();
      expect(store.getState().skipped.has("bad")).toBe(true);
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]?.[0]).toContain("concepts/bad.md：[schema] summary: Required");
      // 坏页修好了：新快照里没有跳过的页，也不再 warn
      store.install(snapshot("b"));
      expect(store.getState().skipped.size).toBe(0);
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });

  it("lazily loads the prebuilt search index without loading page chunks, validates revision, and blocks stale in-flight indexes after live refresh", async () => {
    const revA = snapshot("a");
    const revB = snapshot("b");
    const serializedOf = (s: ReturnType<typeof snapshot>, bodyText: string) =>
      serializeSearchIndex(
        buildIndex(
          s.registry.pages.map((p) => ({
            ...p,
            aliases: [],
            chapters: [],
            relations: [],
            related: [],
            text: bodyText,
          })),
        ),
        s.revision,
      );
    const indexA = serializedOf(revA, "旧版专有词 legacy_alpha");
    const indexB = serializedOf(revB, "新版专有词 fresh_beta");

    const loadPage = vi.fn(async () => {
      throw new Error("检索不应触发单页 chunk 下载");
    });
    let resolveStaleA!: (value: unknown) => void;
    const loadIndex = vi
      .fn()
      .mockResolvedValueOnce({ ...indexA, revision: "c".repeat(64) })
      .mockResolvedValueOnce(indexA);

    const lazyStore = createReaderStore(
      { revision: revA.revision, registry: revA.registry },
      loadPage,
      loadIndex,
    );
    await expect(lazyStore.ensureSearchIndex()).rejects.toThrow("版本");
    // 304 Not Modified flips mode to local while keeping lazy build index valid for the same revision
    await lazyStore.refresh(async () => null);
    expect(lazyStore.getState().mode).toBe("local");
    const loadedIdx = await lazyStore.ensureSearchIndex();
    expect(retrieve("legacy_alpha", loadedIdx).map((h) => h.id)).toEqual(["a"]);
    expect(loadPage).not.toHaveBeenCalled();
    expect(loadIndex).toHaveBeenCalledTimes(2);

    // Stale in-flight build index must never pollute a newer installed live snapshot
    const raceStore = createReaderStore(
      { revision: revA.revision, registry: revA.registry },
      loadPage,
      () =>
        new Promise((done) => {
          resolveStaleA = done;
        }),
    );
    const inFlight = raceStore.ensureSearchIndex();
    expect(() => raceStore.install({ ...revB, searchIndex: { ...indexB, revision: revA.revision } })).toThrow(
      "检索索引",
    );
    raceStore.install({ ...revB, searchIndex: indexB });
    resolveStaleA(indexA);
    const winner = await inFlight;
    expect(retrieve("fresh_beta", winner).map((h) => h.id)).toEqual(["a"]);
    expect(retrieve("legacy_alpha", winner)).toEqual([]);
    expect(retrieve("fresh_beta", await raceStore.ensureSearchIndex()).map((h) => h.id)).toEqual(["a"]);
  });

  it("same-revision live install atomically installs diagrams alongside prefilled pages", async () => {
    const base = snapshot("a");
    const fullWithDiagram = {
      ...base,
      diagrams: [{ id: "figure-alpha", svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' }],
    };
    const loadPage = vi.fn(async () => ({
      revision: base.revision,
      ...base.pageTexts[0]!,
      diagrams: fullWithDiagram.diagrams,
    }));
    const store = createReaderStore(
      { revision: base.revision, registry: base.registry },
      loadPage,
      async () => base.searchIndex,
    );
    store.install(fullWithDiagram);
    await store.ensurePage("a");
    expect(store.getPage("a")?.body).toBe("a");
    expect(store.getState().diagrams.get("figure-alpha")).toBe('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(loadPage).not.toHaveBeenCalled();
  });

  it("refuses missing prebuilt searchIndex without falling back to all-page downloads or client-side buildIndex", async () => {
    const base = snapshot("a");
    const loadPage = vi.fn(async () => ({
      revision: base.revision,
      ...base.pageTexts[0]!,
      diagrams: [],
    }));
    const legacyStore = createReaderStore({ revision: base.revision, registry: base.registry }, loadPage);
    await expect(legacyStore.ensureSearchIndex()).rejects.toThrow("检索索引");
    expect(loadPage).not.toHaveBeenCalled();
    expect(legacyStore.getState().revision).toBe(base.revision);
  });

  it("resolves legacyIds to canonical pages without duplicate downloads, ignores aliases, and preserves current snapshot on conflicting live install", async () => {
    const revA = "a".repeat(64);
    const pageCurrent = {
      id: "current-page",
      legacyIds: ["former-page", "legacy-v0"],
      title: "Current Page",
      type: "concept" as const,
      summary: "Canonical summary.",
      aliases: ["Human Alias", "alias-kebab"],
      file: "concepts/current-page.md",
      sources: ["https://example.com/source"],
      evidence: "I" as const,
      updated: "2026-11-16",
    };
    const pageOther = {
      id: "other-page",
      title: "Other Page",
      type: "concept" as const,
      summary: "Other summary.",
      aliases: [],
      file: "concepts/other-page.md",
      sources: ["https://example.com/other"],
      evidence: "I" as const,
      updated: "2026-11-16",
    };
    const calls: string[] = [];
    const store = createReaderStore(
      { revision: revA, registry: { version: 1, pages: [pageCurrent, pageOther] } },
      async (id) => {
        calls.push(id);
        return {
          revision: revA,
          file: `concepts/${id}.md`,
          text: `---\nid: ${id}\n---\n## 保留锚点\n\n正文 ${id}`,
          diagrams: [],
        };
      },
    );

    expect(store.resolvePageId("former-page")).toBe("current-page");
    expect(store.resolvePageId("current-page")).toBe("current-page");
    expect(store.resolvePageId("alias-kebab")).toBeUndefined();
    expect(store.resolvePageId("missing-id")).toBeUndefined();

    // 旧新 ID 并发与串行请求均只按规范 ID 下载一次，未知 ID 不发请求
    await Promise.all([
      store.ensurePage("former-page"),
      store.ensurePage("current-page"),
      store.ensurePage("alias-kebab"),
      store.ensurePage("missing-id"),
    ]);
    await store.ensurePage("legacy-v0");
    expect(calls).toEqual(["current-page"]);
    expect(store.getPage("former-page")).toBe(store.getPage("current-page"));
    expect(store.getPage("former-page")?.fm.id).toBe("current-page");
    expect(store.getPage("alias-kebab")).toBeUndefined();
    expect(store.getPage("missing-id")).toBeUndefined();

    // live 快照若含跨页重复 legacyIds 或与 canonical ID 冲突，必须拒绝并完整保留当前可用快照
    const revB = "b".repeat(64);
    const makeLive = (pages: (typeof pageCurrent | typeof pageOther)[]) => ({
      revision: revB,
      registry: { version: 1 as const, pages },
      pageTexts: pages.map((p) => ({ file: p.file, text: `---\nid: ${p.id}\n---\n新版 ${p.id}` })),
      searchIndex: serializeSearchIndex(
        buildIndex(
          pages.map((p) => ({ ...p, chapters: [], relations: [], related: [], text: `新版 ${p.id}` })),
        ),
        revB,
      ),
    });

    const beforeState = store.getState();
    const beforeArticle = store.getPage("current-page");
    const dupConflict = makeLive([
      { ...pageCurrent, legacyIds: ["shared-old"] },
      { ...pageOther, legacyIds: ["shared-old"] },
    ]);
    const canonicalConflict = makeLive([{ ...pageCurrent, legacyIds: ["other-page"] }, pageOther]);
    const skippedConflict = {
      ...makeLive([{ ...pageCurrent, legacyIds: ["skipped-page"] }, pageOther]),
      skipped: [{ id: "skipped-page", file: "concepts/skipped-page.md", reason: "[schema] invalid" }],
    };

    expect(() => store.install(dupConflict)).toThrow();
    expect(() => store.install(skippedConflict)).toThrow();
    await expect(store.refresh(async () => canonicalConflict)).rejects.toThrow();
    await expect(store.refresh(async () => skippedConflict)).rejects.toThrow();
    expect(store.getState()).toBe(beforeState);
    expect(store.getPage("former-page")).toBe(beforeArticle);
    expect(store.resolvePageId("former-page")).toBe("current-page");
  });

  it("hydrates stripped heavy fields + packedCompiled on ensurePage and completes all unloaded pages on same-revision live install", async () => {
    const rev = "e".repeat(64);
    const rawPath = `raw/sha256-${"f".repeat(64)}.md`;
    const compiledTree: CompiledNode = {
      type: "root",
      children: [
        {
          type: "element",
          tagName: "p",
          properties: {},
          children: [{ type: "text", value: "紧凑编译正文" }],
        },
      ],
    };
    const fullA = {
      id: "alpha",
      title: "Alpha",
      type: "concept" as const,
      summary: "Alpha summary",
      file: "concepts/alpha.md",
      sources: [
        "https://example.com/c1",
        "vllm-ascend@28bf3a2e:vllm_ascend/a.py#L1-L5",
        `raw:${rawPath.slice(4)}#L1-L2`,
      ],
      rawSources: [rawPath],
      relations: [{ to: "beta", kind: "builds-on" as const, note: "Alpha 建在 Beta 之上" }],
      backlinks: [],
      evidence: "C" as const,
      updated: "2026-11-24",
    };
    const fullB = {
      id: "beta",
      title: "Beta",
      type: "concept" as const,
      summary: "Beta summary",
      file: "concepts/beta.md",
      sources: ["https://example.com/beta"],
      relations: [],
      backlinks: [{ from: "alpha", kind: "enables", note: "Alpha 建在 Beta 之上" }],
      evidence: "S" as const,
      updated: "2026-11-24",
    };

    const stripHeavy = <T extends Record<string, unknown>>({
      sources: _s,
      rawSources: _rs,
      relations: _rel,
      backlinks: _bl,
      ...light
    }: T) => light;

    let resolveLateBeta!: (val: unknown) => void;
    const loadPage = vi.fn((id: string) => {
      if (id === "alpha") {
        return Promise.resolve({
          revision: rev,
          file: fullA.file,
          packedCompiled: packCompiledNode(compiledTree),
          sources: fullA.sources,
          rawSources: fullA.rawSources,
          relations: fullA.relations,
          backlinks: fullA.backlinks,
          diagrams: [],
        });
      }
      return new Promise((resolve) => {
        resolveLateBeta = resolve;
      });
    });
    const loadGraph = vi.fn(async () => ({
      revision: rev,
      edges: [{ from: "alpha", to: "beta", kind: "builds-on" as const, note: "Alpha 建在 Beta 之上" }],
    }));

    const store = createReaderStore(
      { revision: rev, registry: { version: 1, pages: [stripHeavy(fullA), stripHeavy(fullB)] } },
      loadPage,
      undefined,
      undefined,
      loadGraph,
    );

    // 轻目录初始缺省为空数组
    expect(store.getState().pages.find((p) => p.id === "alpha")?.sources).toEqual([]);
    expect(store.getState().pages.find((p) => p.id === "alpha")?.relations).toEqual([]);
    expect(store.getState().pages.find((p) => p.id === "beta")?.backlinks).toEqual([]);

    // 按需加载图谱无需下载单页
    const graph = await store.ensureWikiGraph();
    expect(graph.edges).toEqual([
      { from: "alpha", to: "beta", kind: "builds-on", note: "Alpha 建在 Beta 之上" },
    ]);
    expect(loadGraph).toHaveBeenCalledTimes(1);
    expect(loadPage).not.toHaveBeenCalled();

    // 加载单页 alpha（无 text，仅 packedCompiled）
    await store.ensurePage("alpha");
    const hydratedAlpha = store.getPage("alpha")!;
    expect(hydratedAlpha.body).toBe("");
    expect(hydratedAlpha.compiled).toEqual(compiledTree);
    expect(hydratedAlpha.fm.sources).toEqual(fullA.sources);
    expect(hydratedAlpha.fm.rawSources).toEqual(fullA.rawSources);
    expect(hydratedAlpha.fm.relations).toEqual(fullA.relations);
    expect(store.getState().pages.find((p) => p.id === "alpha")?.sources).toEqual(fullA.sources);

    // beta 在途请求期间同 revision live install 到达：补齐所有页重字段与正文，且晚到的无 text 构建包不冲掉正文
    const inFlightBeta = store.ensurePage("beta");
    const liveSnapshot = {
      revision: rev,
      registry: { version: 1 as const, pages: [fullA, fullB] },
      pageTexts: [
        { file: fullA.file, text: "---\nid: alpha\n---\nLive Alpha 正文", compiled: compiledTree },
        { file: fullB.file, text: "---\nid: beta\n---\nLive Beta 正文", compiled: compiledTree },
      ],
      searchIndex: serializeSearchIndex(
        buildIndex([
          { ...fullA, aliases: [], chapters: [], related: [], text: "Live Alpha 正文" },
          { ...fullB, aliases: [], chapters: [], related: [], text: "Live Beta 正文" },
        ]),
        rev,
      ),
    };
    store.install(liveSnapshot);
    resolveLateBeta({
      revision: rev,
      file: fullB.file,
      packedCompiled: packCompiledNode(compiledTree),
      sources: fullB.sources,
      relations: fullB.relations,
      backlinks: fullB.backlinks,
      diagrams: [],
    });
    await inFlightBeta;

    expect(store.getState().mode).toBe("local");
    expect(store.getState().pages.find((p) => p.id === "beta")?.backlinks).toEqual(fullB.backlinks);
    expect(store.getPage("beta")?.body).toBe("Live Beta 正文");
    expect(store.getPage("alpha")?.body).toBe("Live Alpha 正文");
  });

  it("silent hover prefetch caches the parsed page with zero subscriber notifications and reuses it on navigation", async () => {
    const rev = "d".repeat(64);
    const pageA = {
      id: "alpha",
      title: "Alpha",
      type: "concept" as const,
      summary: "Alpha summary",
      file: "concepts/alpha.md",
      sources: [],
      relations: [],
      backlinks: [],
      evidence: "C" as const,
      updated: "2026-12-10",
    };
    const loadPage = vi.fn(async () => ({
      revision: rev,
      file: pageA.file,
      text: "---\nid: alpha\n---\n静默预取正文",
      diagrams: [{ id: "diag-a", svg: '<svg viewBox="0 0 10 10"/>' }],
    }));
    const store = createReaderStore({ revision: rev, registry: { version: 1, pages: [pageA] } }, loadPage);
    const beforeState = store.getState();
    const listener = vi.fn();
    const unsub = store.subscribe(listener);

    await store.ensurePage("alpha", { silent: true });
    expect(loadPage).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();
    expect(store.getState()).toBe(beforeState);
    expect(store.getState().diagrams.size).toBe(0);

    // 重复悬停不二次请求
    await store.ensurePage("alpha", { silent: true });
    expect(loadPage).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();

    // 真实跳转直接命中缓存，零重复请求，原子提交并仅通知一次
    await store.ensurePage("alpha");
    expect(loadPage).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getPage("alpha")?.body).toBe("静默预取正文");
    expect(store.getState().diagrams.get("diag-a")).toBe('<svg viewBox="0 0 10 10"/>');
    unsub();
  });

  it("supports v2 tiered search sessions, hasInMemorySearchIndex short-circuit, and WP5 kind:'manifest' live refresh", async () => {
    const revA = snapshot("a");
    const revB = snapshot("b");
    const indexA = buildIndex([
      {
        ...revA.registry.pages[0]!,
        aliases: [],
        chapters: [],
        relations: [],
        related: [],
        text: "旧版分片专有词 shard_alpha_only",
      },
    ]);
    const indexB = buildIndex([
      {
        ...revB.registry.pages[0]!,
        aliases: [],
        chapters: [],
        relations: [],
        related: [],
        text: "新版分片专有词 shard_beta_only",
      },
    ]);
    const encA = encodeTieredSearchIndex(indexA, revA.revision);
    const encB = encodeTieredSearchIndex(indexB, revB.revision);

    const loadPage = vi.fn(async (id: string, rev?: string) => ({
      revision: rev ?? revA.revision,
      file: "sources/a.md",
      text: `---\nid: ${id}\n---\n按需正文 ${rev?.slice(0, 4)}`,
      diagrams: [],
    }));
    const loadTier0 = vi.fn(async (rev: string) => (rev === revA.revision ? encA.tier0 : encB.tier0));
    const loadShard = vi.fn(async (hex: string, rev: string) =>
      rev === revA.revision ? encA.shards[hex] : encB.shards[hex],
    );

    const store = createReaderStore(
      { revision: revA.revision, registry: revA.registry },
      loadPage,
      undefined,
      undefined,
      undefined,
      { loadSearchTier0: loadTier0, loadSearchShard: loadShard },
    );

    expect(store.hasInMemorySearchIndex()).toBe(false);
    const sessionA = store.ensureTieredSearchSession()!;
    expect(sessionA).not.toBeNull();
    expect((await sessionA.retrieve("shard_alpha_only")).map((h) => h.id)).toEqual(["a"]);
    expect(loadTier0).toHaveBeenCalledWith(revA.revision);

    // WP5 live manifest install (kind: "manifest", no pageTexts, no searchIndex) switches revision cleanly
    store.install({
      kind: "manifest",
      revision: revB.revision,
      registry: {
        version: 1,
        pages: revB.registry.pages.map(({ sources: _s, ...rest }) => ({ ...rest, hasSources: true })),
      },
      skipped: [],
    });
    expect(store.getState().revision).toBe(revB.revision);
    expect(store.getState().mode).toBe("local");
    expect(store.hasInMemorySearchIndex()).toBe(false);
    expect(store.getPage("a")).toBeUndefined();

    // New revision gets a fresh tiered session and passes revB to loadPage
    const sessionB = store.ensureTieredSearchSession()!;
    expect(sessionB).not.toBe(sessionA);
    expect((await sessionB.retrieve("shard_beta_only")).map((h) => h.id)).toEqual(["a"]);
    expect(await sessionB.retrieve("shard_alpha_only")).toEqual([]);
    await store.ensurePage("a");
    expect(loadPage).toHaveBeenCalledWith("a", revB.revision);
    expect(store.getPage("a")?.body).toBe("按需正文 bbbb");

    // Full snapshot install sets hasInMemorySearchIndex() = true
    store.install(revA);
    expect(store.hasInMemorySearchIndex()).toBe(true);
    expect(store.hasInMemorySearchIndex(revB.revision)).toBe(false);
  });

  it("accepts built-in buildRevision fallback for page/search when local API goes offline after live manifest, while rejecting unrelated revisions", async () => {
    const revBuild = snapshot("a");
    const revLive = snapshot("b");
    const revBogus = "c".repeat(64);
    const buildIndexObj = buildIndex([
      {
        ...revBuild.registry.pages[0]!,
        aliases: [],
        chapters: [],
        relations: [],
        related: [],
        text: "内置静态兜底词 builtin_offline_token",
      },
    ]);
    const encBuild = encodeTieredSearchIndex(buildIndexObj, revBuild.revision);

    let returnBogus = false;
    const store = createReaderStore(
      { revision: revBuild.revision, registry: revBuild.registry },
      async (id) => ({
        revision: returnBogus ? revBogus : revBuild.revision,
        file: "sources/a.md",
        text: `---\nid: ${id}\n---\n静态兜底正文`,
        diagrams: [],
      }),
      undefined,
      undefined,
      undefined,
      {
        loadSearchTier0: async () =>
          returnBogus ? { ...encBuild.tier0, revision: revBogus } : encBuild.tier0,
        loadSearchShard: async (hex) => encBuild.shards[hex],
      },
    );

    // Switch to live manifest revision, then simulate API offline falling back to revBuild
    store.install({
      kind: "manifest",
      revision: revLive.revision,
      registry: revLive.registry,
      skipped: [],
    });
    expect(store.getState().mode).toBe("local");

    await store.ensurePage("a");
    expect(store.getPage("a")?.body).toBe("静态兜底正文");

    const session = store.ensureTieredSearchSession()!;
    const hits = await session.retrieve("builtin_offline_token");
    expect(hits.map((h) => h.id)).toEqual(["a"]);
    expect(session.revision).toBe(revBuild.revision);

    // Unrelated revision revBogus must still be rejected
    returnBogus = true;
    store.install({
      kind: "manifest",
      revision: "d".repeat(64),
      registry: revLive.registry,
      skipped: [],
    });
    await expect(store.ensurePage("a")).rejects.toThrow("目录不一致");
    await expect(store.ensureTieredSearchSession()!.ensureTier0()).rejects.toThrow("目录不一致");
  });

  it("A1.2: 200 same-revision and 304 Not Modified live reconnects evict fallback page/search entries and increment liveSyncEpoch", async () => {
    const revBuild = snapshot("b");
    const revLive = snapshot("c");
    let serveLive = false;
    const store = createReaderStore(
      { revision: revBuild.revision, registry: revBuild.registry },
      async (id) => ({
        revision: serveLive ? revLive.revision : revBuild.revision,
        file: "sources/a.md",
        text: `---\nid: ${id}\n---\n${serveLive ? "实时本地正文" : "静态兜底正文"}`,
        diagrams: [],
      }),
    );

    store.install({
      kind: "manifest",
      revision: revLive.revision,
      registry: revLive.registry,
      skipped: [],
    });
    const epochBeforeFallback = store.getState().liveSyncEpoch;
    await store.ensurePage("a");
    expect(store.getPage("a")?.body).toBe("静态兜底正文");

    // Reconnect returning 304 Not Modified (`refresh` loader returns null) must evict stale fallback page & bump liveSyncEpoch
    serveLive = true;
    await store.refresh(async () => null);
    expect(store.getState().liveSyncEpoch).toBeGreaterThan(epochBeforeFallback);
    expect(store.getPage("a")).toBeUndefined();
    await store.ensurePage("a");
    expect(store.getPage("a")?.body).toBe("实时本地正文");

    // Same-revision live 200 OK install after another fallback must also evict fallback entries
    serveLive = false;
    store.install({
      kind: "manifest",
      revision: revLive.revision,
      registry: revLive.registry,
      skipped: [],
    });
    const prevEpoch = store.getState().liveSyncEpoch;
    // Simulate a fresh page cached under fallback revision
    const store2 = createReaderStore(
      { revision: revBuild.revision, registry: revBuild.registry },
      async (id) => ({
        revision: serveLive ? revLive.revision : revBuild.revision,
        file: "sources/a.md",
        text: `---\nid: ${id}\n---\n${serveLive ? "实时 200 正文" : "静态兜底正文"}`,
        diagrams: [],
      }),
    );
    store2.install({
      kind: "manifest",
      revision: revLive.revision,
      registry: revLive.registry,
      skipped: [],
    });
    await store2.ensurePage("a");
    expect(store2.getPage("a")?.body).toBe("静态兜底正文");
    const before200 = store2.getState().liveSyncEpoch;
    serveLive = true;
    store2.install({
      kind: "manifest",
      revision: revLive.revision,
      registry: revLive.registry,
      skipped: [],
    });
    expect(store2.getState().liveSyncEpoch).toBeGreaterThan(before200);
    expect(store2.getPage("a")).toBeUndefined();
    await store2.ensurePage("a");
    expect(store2.getPage("a")?.body).toBe("实时 200 正文");
    expect(prevEpoch).toBeGreaterThanOrEqual(0);
  });

  it("#32-4a/b/c/d: discards late fallback crossing 304, rejects Build evidence for Live page, restores manifest relations on eviction, and resets epoch on search-only fallback", async () => {
    const revBuild = snapshot("b");
    const revLive = snapshot("c");
    const baseManifestPages = revLive.registry.pages.map((p) => ({
      ...p,
      sources: [] as string[],
      relations: [],
    }));

    // (a) Late first fallback page settling AFTER 304 (when hadFallbackLoad was still false) must be discarded & retried from live
    let resolveFirstFetch!: (value: unknown) => void;
    let pageCalls = 0;
    const storeA = createReaderStore(
      { revision: revBuild.revision, registry: revBuild.registry },
      async (id) => {
        pageCalls++;
        if (pageCalls === 1) {
          return new Promise((resolve) => {
            resolveFirstFetch = resolve;
          });
        }
        return {
          revision: revLive.revision,
          file: "sources/a.md",
          text: `---\nid: ${id}\n---\n重连后的 Live 正文`,
          diagrams: [],
        };
      },
    );
    storeA.install({
      kind: "manifest",
      revision: revLive.revision,
      registry: { version: 1, pages: baseManifestPages },
      skipped: [],
    });
    const inFlightPage = storeA.ensurePage("a");
    // 304 arrives while first fallback load is still in flight (hadFallbackLoad === false)
    await storeA.refresh(async () => null);
    resolveFirstFetch({
      revision: revBuild.revision,
      file: "sources/a.md",
      text: "---\nid: a\n---\n迟到的 Build 兜底正文",
      diagrams: [],
    });
    await inFlightPage;
    expect(pageCalls).toBe(2);
    expect(storeA.getPage("a")?.body).toBe("重连后的 Live 正文");

    // (b) Live page B must reject Build evidence A instead of caching mismatched source lines; Fallback page A accepts Build evidence A
    let serveLivePage = true;
    let serveLiveEvidence = false;
    const storeB = createReaderStore(
      { revision: revBuild.revision, registry: revBuild.registry },
      async (id) => ({
        revision: serveLivePage ? revLive.revision : revBuild.revision,
        file: "sources/a.md",
        text: `---\nid: ${id}\n---\n${serveLivePage ? "Live 正文" : "Fallback 正文"}`,
        relations: serveLivePage ? [] : [{ to: "a", kind: "builds-on" as const, note: "旧兜底关系" }],
        sources: serveLivePage ? ["https://live.example/a"] : ["https://build.example/a"],
        diagrams: [],
      }),
      undefined,
      async (id) => ({
        version: 1,
        revision: serveLiveEvidence ? revLive.revision : revBuild.revision,
        pageId: id,
        pageSources: [],
        diagrams: [],
        entries: {},
      }),
    );
    storeB.install({
      kind: "manifest",
      revision: revLive.revision,
      registry: { version: 1, pages: baseManifestPages },
      skipped: [],
    });
    await storeB.ensurePage("a");
    await expect(storeB.ensurePageEvidence("a")).rejects.toThrow("证据版本与当前页面不一致");
    expect(storeB.getPageEvidence("a")).toBeUndefined();

    serveLiveEvidence = true;
    const liveEv = await storeB.ensurePageEvidence("a");
    expect(liveEv.revision).toBe(revLive.revision);

    // (c) Fallback page relations/sources written onto state.pages must be restored to original manifest entries on 304 eviction
    serveLivePage = false;
    serveLiveEvidence = false;
    const storeC = createReaderStore(
      { revision: revBuild.revision, registry: revBuild.registry },
      async (id) => ({
        revision: revBuild.revision,
        file: "sources/a.md",
        text: `---\nid: ${id}\n---\nFallback 正文`,
        relations: [{ to: "b", kind: "builds-on" as const, note: "兜底关系" }],
        sources: ["https://build.example/a"],
        diagrams: [],
      }),
      undefined,
      async (id) => ({
        version: 1,
        revision: revBuild.revision,
        pageId: id,
        pageSources: [],
        diagrams: [],
        entries: {},
      }),
    );
    storeC.install({
      kind: "manifest",
      revision: revLive.revision,
      registry: { version: 1, pages: baseManifestPages },
      skipped: [],
    });
    await storeC.ensurePage("a");
    expect(storeC.getState().pages[0]?.relations).toHaveLength(1);
    expect(storeC.getState().pages[0]?.sources).toEqual(["https://build.example/a"]);
    // Fallback page A accepts matching Build evidence A
    expect((await storeC.ensurePageEvidence("a")).revision).toBe(revBuild.revision);
    // Live 304 evicts fallback page + evidence and restores original manifest entries on state.pages
    await storeC.refresh(async () => null);
    expect(storeC.getPage("a")).toBeUndefined();
    expect(storeC.getPageEvidence("a")).toBeUndefined();
    expect(storeC.getState().pages[0]?.relations).toEqual([]);
    expect(storeC.getState().pages[0]?.sources).toEqual([]);

    // (d) Search-only fallback (no page/graph/evidence loaded) marks fallback so next live 304 bumps liveSyncEpoch
    const storeD = createReaderStore(revBuild);
    storeD.install({
      kind: "manifest",
      revision: revLive.revision,
      registry: { version: 1, pages: baseManifestPages },
      skipped: [],
    });
    const beforeSearchFallbackEpoch = storeD.getState().liveSyncEpoch;
    storeD.markFallbackUsed(revBuild.revision);
    await storeD.refresh(async () => null);
    expect(storeD.getState().liveSyncEpoch).toBeGreaterThan(beforeSearchFallbackEpoch);
  });

  it("enforces strict boolean hasSources and full evidence schema validation on same-revision HTTP refresh & evidence payloads", async () => {
    const revA = snapshot("a");
    const store = createReaderStore(
      { revision: revA.revision, registry: revA.registry },
      async () => ({ revision: revA.revision, ...revA.pageTexts[0], diagrams: [] }),
      undefined,
      async (id) => ({
        version: 1,
        revision: revA.revision,
        pageId: id,
        pageSources: ["vllm@abc1234:a.py#L1-L2"],
        diagrams: [{ diagramId: "d1", caption: "cap", pins: "not-an-array" }],
        entries: {
          "vllm@abc1234:a.py#L1-L2": {
            ref: "vllm@abc1234:a.py#L1-L2",
            kind: "repo",
            status: "ok",
            repo: "vllm",
            commit: "abc1234",
            path: "a.py",
            // Missing versionRefs and lines -> would crash EvidencePane without validation
          },
        },
      }),
    );

    // Same-revision HTTP manifest with non-boolean hasSources: "false" must reject via Zod
    await expect(
      store.refresh(async () => ({
        kind: "manifest",
        revision: revA.revision,
        registry: {
          version: 1,
          pages: [{ ...revA.registry.pages[0], hasSources: "false" }],
        },
        skipped: [],
      })),
    ).rejects.toThrow();

    // Malformed evidence payload missing versionRefs / lines / pins must reject before reaching EvidencePane
    await expect(store.ensurePageEvidence("a")).rejects.toThrow();
  });
});
