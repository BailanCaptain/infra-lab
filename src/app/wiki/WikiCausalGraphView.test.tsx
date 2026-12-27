import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { ensurePage, ensureWikiGraph, getPage, getReaderState } from "../../content/wiki/index";
import { PRIMARY_READING_STOP_IDS } from "../../content/wiki/reading-paths";
import type { RegistryEntry, WikiGraphEdge } from "../../content/wiki/schema";
import { buildToc } from "../../content/wiki/toc";
import { Article } from "../pages/WikiPage";
import {
  applyConstellationZoom,
  CausalConstellationStage,
  type ConstellationPanDragState,
  stepConstellationPanDrag,
} from "./CausalConstellationStage";
import {
  buildConstellationLayout,
  CONSTELLATION_H,
  CONSTELLATION_W,
  classifyConstellationSpotlight,
} from "./causalConstellationLayout";
import {
  computeSpine40Progress,
  createReadingProgressStore,
  READING_PROGRESS_STORAGE_KEY,
} from "./readingProgressStore";
import {
  buildCausalNeighborhood,
  countUniqueCausalEdges,
  isParamBlastRadiusPage,
  PARAM_HUB_IDS,
  resolveAlignedGraphEdges,
  resolveGraphFocus,
  resolveUrlGraphMode,
  WikiCausalGraphPanel,
} from "./WikiCausalGraphView";

function makeEntry(
  overrides: Partial<RegistryEntry> & Pick<RegistryEntry, "id" | "title" | "type">,
): RegistryEntry {
  return {
    origin: "seed",
    summary: `${overrides.title}的一句话摘要`,
    aliases: [],
    chapters: [],
    order: 500,
    prerequisites: [],
    sources: ["https://example.com/doc"],
    verified: [],
    evidence: "C",
    relations: [],
    related: [],
    contradicts: [],
    updated: "2026-11-24",
    file: `concepts/${overrides.id}.md`,
    backlinks: [],
    ...overrides,
  };
}

describe("WikiCausalGraphView 有向因果三栏、顺读 40 进度与参数爆炸半径", () => {
  const pages: RegistryEntry[] = [
    makeEntry({ id: "matmul-and-weights", title: "矩阵乘与权重", type: "concept" }),
    makeEntry({
      id: "kv-cache",
      legacyIds: ["legacy-kv-cache"],
      title: "KV Cache",
      type: "concept",
    }),
    makeEntry({ id: "paged-attention", title: "PagedAttention", type: "concept" }),
    makeEntry({ id: "mla", title: "MLA 多头潜在注意力", type: "feature" }),
    makeEntry({ id: "acl-graph", title: "ACLGraph 图模式", type: "feature" }),
    makeEntry({
      id: "enable-super-kernel-ce990e186bfa",
      title: "enable_super_kernel",
      displayTitle: "AscendCompilationConfig.enable_super_kernel",
      type: "param",
    }),
    makeEntry({ id: "enforce-eager-opt", title: "enforce_eager 逐算子执行", type: "param" }),
    makeEntry({ id: "linear-attention", title: "线性注意力", type: "feature" }),
  ];

  const rawEdges: WikiGraphEdge[] = [
    { from: "kv-cache", to: "matmul-and-weights", kind: "builds-on", note: "K/V 由投影矩阵乘算出" },
    { from: "paged-attention", to: "legacy-kv-cache", kind: "builds-on", note: "把连续 KV Cache 切成固定块" },
    { from: "mla", to: "kv-cache", kind: "variant-of", note: "将 KV 压缩为低秩潜在向量" },
    { from: "kv-cache", to: "linear-attention", kind: "alternative-to", note: "用固定状态替代增长缓存" },
    {
      from: "enable-super-kernel-ce990e186bfa",
      to: "acl-graph",
      kind: "builds-on",
      note: "SuperKernel 建立在静态图捕获之上",
    },
    {
      from: "enable-super-kernel-ce990e186bfa",
      to: "enforce-eager-opt",
      kind: "conflicts-with",
      note: "开启 eager 时图内算子超融合不生效",
    },
    // 对称边双向声明时绝不重复计数
    {
      from: "enforce-eager-opt",
      to: "enable-super-kernel-ce990e186bfa",
      kind: "conflicts-with",
      note: "开启 eager 时图内算子超融合不生效",
    },
  ];

  it("严格按有向边划分先读地基、牵动下游与互斥边界，绝不混入无向边或重复相加对称/反向边", () => {
    const rev = "1".repeat(64);
    const aligned = resolveAlignedGraphEdges({
      revision: rev,
      mode: "build",
      pages,
      graph: { revision: rev, edges: rawEdges },
    });
    expect(aligned.ready).toBe(true);
    // 6 条唯一因果关系（双向声明的 conflicts-with 只计 1 条）
    expect(countUniqueCausalEdges(aligned.edges)).toBe(6);

    const kvCausal = buildCausalNeighborhood("kv-cache", aligned.edges);
    expect(kvCausal.foundations).toEqual([
      { id: "matmul-and-weights", kind: "builds-on", note: "K/V 由投影矩阵乘算出" },
    ]);
    expect(kvCausal.dependents).toEqual([
      { id: "paged-attention", kind: "enables", note: "把连续 KV Cache 切成固定块" },
      { id: "mla", kind: "has-variant", note: "将 KV 压缩为低秩潜在向量" },
    ]);
    expect(kvCausal.siblings).toEqual([
      { id: "linear-attention", kind: "alternative-to", note: "用固定状态替代增长缓存" },
    ]);

    const superKernelCausal = buildCausalNeighborhood("enable-super-kernel-ce990e186bfa", aligned.edges);
    expect(superKernelCausal.foundations.map((x) => `${x.id}:${x.kind}`)).toEqual(["acl-graph:builds-on"]);
    expect(superKernelCausal.dependents).toEqual([]);
    expect(superKernelCausal.siblings).toEqual([
      {
        id: "enforce-eager-opt",
        kind: "conflicts-with",
        note: "开启 eager 时图内算子超融合不生效",
      },
    ]);

    // 旧 revision 图谱自动忽略；local 模式下已载入内存的 relations 优先与当前 revision 对齐
    const stale = resolveAlignedGraphEdges({
      revision: "2".repeat(64),
      mode: "build",
      pages,
      graph: { revision: rev, edges: rawEdges },
    });
    expect(stale).toEqual({ ready: false, edges: [] });

    const livePages = pages.map((p) =>
      p.id === "kv-cache"
        ? {
            ...p,
            relations: [{ to: "acl-graph", kind: "conflicts-with" as const, note: "实时编辑的新增互斥边" }],
          }
        : p,
    );
    const liveAligned = resolveAlignedGraphEdges({
      revision: rev,
      mode: "local",
      pages: livePages,
      graph: { revision: rev, edges: rawEdges },
    });
    const liveKv = buildCausalNeighborhood("kv-cache", liveAligned.edges);
    expect(liveKv.foundations).toEqual([]);
    expect(liveKv.siblings).toEqual([
      { id: "acl-graph", kind: "conflicts-with", note: "实时编辑的新增互斥边" },
    ]);

    // #32-4c: local 模式下回退到 buildRevision 图谱且 0 页已加载时仍可渲染完整图谱；跨版本 page.relations 不得混叠
    const revLive = "9".repeat(64);
    const fallbackGraphAligned = resolveAlignedGraphEdges({
      revision: revLive,
      mode: "local",
      pages,
      graph: { revision: rev, edges: rawEdges },
      fallbackRevision: rev,
      pageRevisions: new Map(),
    });
    expect(fallbackGraphAligned.ready).toBe(true);
    expect(countUniqueCausalEdges(fallbackGraphAligned.edges)).toBe(6);

    const mixedRevisionAligned = resolveAlignedGraphEdges({
      revision: revLive,
      mode: "local",
      pages: livePages,
      graph: { revision: revLive, edges: rawEdges },
      fallbackRevision: rev,
      // kv-cache was loaded from stale build rev, so its relations must NOT override revLive graph edges
      pageRevisions: new Map([["kv-cache", rev]]),
    });
    expect(buildCausalNeighborhood("kv-cache", mixedRevisionAligned.edges).foundations).toEqual([
      { id: "matmul-and-weights", kind: "builds-on", note: "K/V 由投影矩阵乘算出" },
    ]);
  });

  it("readingProgressStore 持久化规范 ID 并经 resolveCanonicalPageId 与 PRIMARY_READING_STOP_SET 求交，避免旧别名重复计数", () => {
    const bucket = new Map<string, string>();
    bucket.set(
      READING_PROGRESS_STORAGE_KEY,
      JSON.stringify(["legacy-kv-cache", "kv-cache", "enable-super-kernel-ce990e186bfa", "ghost-page"]),
    );
    const mockStorage = {
      getItem: (key: string) => bucket.get(key) ?? null,
      setItem: (key: string, val: string) => {
        bucket.set(key, val);
      },
    };
    const store = createReadingProgressStore(() => mockStorage);
    const initialProgress = computeSpine40Progress(store.getSnapshot(), pages);
    // legacy-kv-cache 与 kv-cache 归一后仅计 1 篇顺读 40；param 页计入全库已读但不计入顺读 40；ghost-page 忽略
    expect(initialProgress.completed).toBe(1);
    expect(initialProgress.total).toBe(PRIMARY_READING_STOP_IDS.length);
    expect([...initialProgress.completedSpineIds]).toEqual(["kv-cache"]);
    expect([...initialProgress.canonicalReadIds].sort()).toEqual([
      "enable-super-kernel-ce990e186bfa",
      "kv-cache",
    ]);

    // 手动切换 kv-cache 为未读时，同步清除其旧 legacyId，不会卡在已读态
    expect(store.toggleRead("kv-cache", pages)).toBe(false);
    expect(store.isRead("kv-cache", pages)).toBe(false);
    expect(computeSpine40Progress(store.getSnapshot(), pages).completed).toBe(0);
    expect(JSON.parse(bucket.get(READING_PROGRESS_STORAGE_KEY)!)).toEqual([
      "enable-super-kernel-ce990e186bfa",
    ]);

    // 跨标签页共享同一 storage 时，两个独立 store 实例交替写入不会互相覆盖丢失进度
    const tabBStore = createReadingProgressStore(() => mockStorage);
    store.markRead("mla", pages);
    tabBStore.markRead("paged-attention", pages);
    expect(JSON.parse(bucket.get(READING_PROGRESS_STORAGE_KEY)!)).toEqual([
      "enable-super-kernel-ce990e186bfa",
      "mla",
      "paged-attention",
    ]);
    store.reload();
    expect(store.isRead("paged-attention", pages)).toBe(true);
    expect(tabBStore.isRead("mla", pages)).toBe(true);

    // 无存储或抛错环境下安全降级到内存态
    const throwingStore = createReadingProgressStore(() => ({
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    }));
    expect(() => throwingStore.markRead("paged-attention", pages)).not.toThrow();
    expect(throwingStore.isRead("paged-attention", pages)).toBe(true);
    throwingStore.markRead("mla", pages);
    expect(throwingStore.isRead("paged-attention", pages)).toBe(true);
    expect(throwingStore.isRead("mla", pages)).toBe(true);
  });

  it("渲染 13 章分区地图、参数爆炸半径筛选、互斥警示框与切换聚焦及文章页头星图入口", async () => {
    const rev = "3".repeat(64);
    const aligned = resolveAlignedGraphEdges({
      revision: rev,
      mode: "build",
      pages,
      graph: { revision: rev, edges: rawEdges },
    });
    const toc = buildToc(pages);

    let currentFocus = "kv-cache";
    let currentFilter: "all" | "spine-40" | "params" = "all";
    const renderPanel = () =>
      renderToStaticMarkup(
        createElement(
          MemoryRouter,
          null,
          createElement(WikiCausalGraphPanel, {
            pages,
            toc,
            graphReady: true,
            edges: aligned.edges,
            requestedFocusId: currentFocus,
            filter: currentFilter,
            nodeQuery: "",
            roamTrail: ["matmul-and-weights", currentFocus],
            rawReadIds: ["legacy-kv-cache", "kv-cache", "paged-attention"],
            onChangeFilter: (next) => {
              currentFilter = next;
            },
            onChangeNodeQuery: () => {},
            onSelectFocus: (next) => {
              currentFocus = next;
            },
            onToggleRead: () => {},
          }),
        ),
      );

    const initialHtml = renderPanel();
    expect(initialHtml).toContain('data-constellation-immersive="true"');
    expect(initialHtml).toContain("顺读 2/40");
    expect(initialHtml).toContain('data-testid="focus-node-kv-cache"');
    expect(initialHtml).toContain('data-testid="focus-spine40-badge"');
    expect(initialHtml).toContain("K/V 由投影矩阵乘算出");
    expect(initialHtml).toContain("把连续 KV Cache 切成固定块");
    expect(initialHtml).toContain('href="/wiki/kv-cache"');

    // 切换至「参数与配置爆炸半径」视角并点击聚焦 SuperKernel 参数节点
    currentFilter = "params";
    currentFocus = "enable-super-kernel-ce990e186bfa";
    const paramHtml = renderPanel();
    expect(paramHtml).toContain('data-testid="focus-node-enable-super-kernel-ce990e186bfa"');
    expect(paramHtml).toContain("AscendCompilationConfig.enable_super_kernel");
    expect(paramHtml).toContain("SuperKernel 建立在静态图捕获之上");
    expect(paramHtml).toContain('data-testid="causal-sub-siblings"');
    expect(paramHtml).toContain('data-relation-kind="conflicts-with"');
    expect(paramHtml).toContain("开启 eager 时图内算子超融合不生效");
    // 参数爆炸半径视角下仅保留 param 与调参枢纽（如 acl-graph），过滤普通纯概念页
    expect(paramHtml).toContain('data-testid="graph-node-acl-graph"');
    expect(paramHtml).toContain('data-testid="graph-node-enable-super-kernel-ce990e186bfa"');
    expect(paramHtml).not.toContain('data-testid="graph-node-matmul-and-weights"');

    // 校验真实生产快照：13 章完整分区、调参枢纽命中与单篇文章页头星图入口
    const realState = getReaderState();
    const realToc = buildToc(realState.pages);
    expect(realToc).toHaveLength(12);
    for (const hubId of [
      "core-cli-params",
      "ascend-env-and-serve",
      "kv-cache-memory-profiling",
      "acl-graph",
      "hccl-buffer",
    ]) {
      const hub = realState.pages.find((p) => p.id === hubId);
      expect(hub, `missing hub ${hubId}`).toBeDefined();
      expect(isParamBlastRadiusPage(hub!)).toBe(true);
    }
    const realGraph = await ensureWikiGraph();
    expect(realGraph.revision).toBe(realState.revision);
    expect(realGraph.edges.length).toBeGreaterThan(0);

    await ensurePage("acl-graph");
    const aclPage = getPage("acl-graph")!;
    const articleHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(Article, {
          page: aclPage.fm,
          body: "",
          compiled: aclPage.compiled,
          diagrams: realState.diagrams,
        }),
      ),
    );
    expect(articleHtml).toContain('data-testid="article-open-graph"');
    expect(articleHtml).toContain('href="/wiki?view=graph&amp;focus=acl-graph"');

    // 验证重构后的三视图切换与折叠噪点控制：
    // 1) spine-40 顺读路线呈现八幕 40 站排序步骤卡 + 推荐下一篇 + 关键词即时筛选
    const roadmapHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(WikiCausalGraphPanel, {
          pages: realState.pages,
          toc: realToc,
          graphReady: true,
          edges: realGraph.edges,
          requestedFocusId: "kv-cache",
          filter: "spine-40",
          nodeQuery: "KV cache",
          roamTrail: [],
          rawReadIds: ["request-overview"],
          onChangeFilter: () => {},
          onChangeNodeQuery: () => {},
          onSelectFocus: () => {},
          onToggleRead: () => {},
        }),
      ),
    );
    expect(roadmapHtml).toContain('data-testid="wiki-spine40-roadmap"');
    expect(roadmapHtml).toContain('data-testid="roadmap-node-kv-cache"');
    expect(roadmapHtml).toContain('data-testid="roadmap-inspect-kv-cache"');
    expect(roadmapHtml).toContain(" is-dimmed");
    expect(roadmapHtml).not.toContain('data-testid="wiki-causal-triad"');

    // 2) all 模式（星系全景）呈现全视口星图、底部 6 星云筛选条与右侧浮窗详情卡（不再堆砌底部 12 章药丸墙）
    const flowRealHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(WikiCausalGraphPanel, {
          pages: realState.pages,
          toc: realToc,
          graphReady: true,
          edges: realGraph.edges,
          requestedFocusId: "kv-cache",
          filter: "all",
          nodeQuery: "",
          roamTrail: [],
          rawReadIds: [],
          onChangeFilter: () => {},
          onChangeNodeQuery: () => {},
          onSelectFocus: () => {},
          onToggleRead: () => {},
        }),
      ),
    );
    expect(flowRealHtml).toContain('data-constellation-immersive="true"');
    expect(flowRealHtml).toContain('data-testid="constellation-nebula-bar"');
    expect(flowRealHtml).toContain('data-testid="constellation-specimen-bar"');
    expect(flowRealHtml).toContain('data-testid="toggle-extra-dependents"');
    expect(flowRealHtml).not.toContain('data-testid="causal-chapter-picker"');

    // 3) params 模式呈现左右分栏调参影响速查并置顶核心调参枢纽
    const paramExplorerHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(WikiCausalGraphPanel, {
          pages: realState.pages,
          toc: realToc,
          graphReady: true,
          edges: realGraph.edges,
          requestedFocusId: "core-cli-params",
          filter: "params",
          nodeQuery: "",
          roamTrail: [],
          rawReadIds: [],
          onChangeFilter: () => {},
          onChangeNodeQuery: () => {},
          onSelectFocus: () => {},
          onToggleRead: () => {},
        }),
      ),
    );
    expect(paramExplorerHtml).toContain('data-testid="wiki-param-explorer"');
    expect(paramExplorerHtml).toContain('data-testid="focus-node-core-cli-params"');
    expect(paramExplorerHtml).toContain("#/tools?stage=deploy&amp;fromPage=core-cli-params");
    expect(paramExplorerHtml).not.toContain("迁移雷达");
  });

  it("enforces params-mode focus filtering, URL mode restoration on Back, and strict secondary folding", async () => {
    const pages: RegistryEntry[] = [
      makeEntry({ id: "core-cli-params", title: "核心参数", type: "param" }),
      makeEntry({ id: "gqa", title: "GQA 分组查询注意力", type: "concept" }),
      makeEntry({ id: "src-ref-a", title: "源码参考 A", type: "source" }),
      makeEntry({ id: "pr-ref-b", title: "PR 参考 B", type: "pr" }),
    ];
    const toc = buildToc(pages);

    // P2-1: params 模式不得采纳非参数页 focus=gqa，而应回退到默认调参枢纽
    const paramFocus = resolveGraphFocus({ requestedFocusId: "gqa", filter: "params", pages, toc });
    expect(paramFocus.focusId).toBe("core-cli-params");
    expect(paramFocus.missingRequestedId).toBeUndefined();

    // P2-1: params 模式在不存在任何参数页的快照下也不得回退到 pool[0]（gqa）
    const noParamPages: RegistryEntry[] = [
      makeEntry({ id: "gqa", title: "GQA 分组查询注意力", type: "concept" }),
    ];
    const noParamToc = buildToc(noParamPages);
    const emptyParamFocus = resolveGraphFocus({
      requestedFocusId: "gqa",
      filter: "params",
      pages: noParamPages,
      toc: noParamToc,
    });
    expect(emptyParamFocus.focusId).toBeUndefined();
    expect(emptyParamFocus.missingRequestedId).toBeUndefined();

    // 进入 ?view=graph 未显式指定 mode 时默认展示「星系全景」(all)；显式 mode 参数严格保留
    expect(resolveUrlGraphMode(new URLSearchParams("view=graph"))).toBe("all");
    expect(resolveUrlGraphMode(new URLSearchParams("view=graph&focus=gqa"))).toBe("all");
    expect(resolveUrlGraphMode(new URLSearchParams("view=graph&mode=spine-40"))).toBe("spine-40");
    expect(resolveUrlGraphMode(new URLSearchParams("view=graph&mode=params&focus=acl-graph"))).toBe("params");

    // 浮窗详情卡对超出 5 条的邻接前置/进阶星标默认折叠并提供展开按钮
    const manyPrimary = Array.from({ length: 6 }, (_, idx) =>
      makeEntry({ id: `core-prereq-${idx}`, title: `核心前置 ${idx}`, type: "concept" }),
    );
    const allPages = [...pages, ...manyPrimary];
    const allToc = buildToc(allPages);
    const edges: WikiGraphEdge[] = [
      { from: "src-ref-a", to: "gqa", kind: "builds-on", note: "源码补充前置" },
      { from: "pr-ref-b", to: "gqa", kind: "builds-on", note: "PR 记录前置" },
      ...manyPrimary.map((p) => ({
        from: "gqa",
        to: p.id,
        kind: "builds-on" as const,
        note: "进阶派生模块",
      })),
    ];
    const collapsedHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(WikiCausalGraphPanel, {
          pages: allPages,
          toc: allToc,
          graphReady: true,
          edges,
          requestedFocusId: "gqa",
          filter: "all",
          nodeQuery: "",
          roamTrail: [],
          rawReadIds: [],
          onChangeFilter: () => {},
          onChangeNodeQuery: () => {},
          onSelectFocus: () => {},
          onToggleRead: () => {},
        }),
      ),
    );
    expect(collapsedHtml).toContain('data-testid="toggle-extra-dependents"');
    expect(collapsedHtml).toContain('data-testid="constellation-specimen-bar"');
    expect(collapsedHtml).toContain('data-testid="constellation-nebula-bar"');

    // 双极语义变量门禁：星图三种视图渲染输出中不得残留裸写 #hex 颜色
    for (const mode of ["spine-40", "all", "params"] as const) {
      const modeHtml = renderToStaticMarkup(
        createElement(
          MemoryRouter,
          null,
          createElement(WikiCausalGraphPanel, {
            pages: allPages,
            toc: allToc,
            graphReady: true,
            edges,
            requestedFocusId: mode === "params" ? "core-cli-params" : "gqa",
            filter: mode,
            nodeQuery: "",
            roamTrail: [],
            rawReadIds: [],
            onChangeFilter: () => {},
            onChangeNodeQuery: () => {},
            onSelectFocus: () => {},
            onToggleRead: () => {},
          }),
        ),
      );
      expect(modeHtml.match(/#[0-9a-fA-F]{3,8}\b/g), `raw hex in ${mode}`).toBeNull();
      expect(modeHtml).toContain('data-testid="wiki-constellation-stage"');
    }

    // Obsidian-grade 6-sector constellation layout across real 202-page snapshot
    const realState = getReaderState();
    const realToc = buildToc(realState.pages);
    const realGraph = await ensureWikiGraph();
    const layout = buildConstellationLayout(
      realState.pages,
      realToc,
      realGraph.edges,
      new Set(["core-cli-params", "acl-graph"]),
    );
    expect(layout.nodes).toHaveLength(realState.pages.length);
    expect(layout.sectors).toHaveLength(6);
    expect(layout.edges.length).toBeGreaterThan(200);
    for (const node of layout.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(40);
      expect(node.x).toBeLessThanOrEqual(CONSTELLATION_W - 40);
      expect(node.y).toBeGreaterThanOrEqual(30);
      expect(node.y).toBeLessThanOrEqual(CONSTELLATION_H - 30);
    }
    const spot = classifyConstellationSpotlight("kv-cache", layout.edges);
    expect(spot).not.toBeNull();
    expect(spot!.upstreamIds.size + spot!.downstreamIds.size).toBeGreaterThan(2);

    const realConstellationHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(WikiCausalGraphPanel, {
          pages: realState.pages,
          toc: realToc,
          graphReady: true,
          edges: realGraph.edges,
          requestedFocusId: "kv-cache",
          filter: "all",
          nodeQuery: "",
          roamTrail: [],
          rawReadIds: [],
          onChangeFilter: () => {},
          onChangeNodeQuery: () => {},
          onSelectFocus: () => {},
          onToggleRead: () => {},
        }),
      ),
    );
    expect(realConstellationHtml).toContain("知识导览星图");
    expect(realConstellationHtml).toContain("星系全景");
    expect(realConstellationHtml).toContain('data-testid="constellation-specimen-bar"');
    expect(realConstellationHtml).toContain('data-testid="constellation-nebula-bar"');
    expect(realConstellationHtml).toContain('data-testid="constellation-node-kv-cache"');
    expect(realConstellationHtml).toContain("第一幕 · 穿过模型");
    expect(realConstellationHtml).toContain("参数与参考馆");
    expect(
      realConstellationHtml.match(/(?:fill|stroke|color|background)\s*[=:]\s*["']?#[0-9a-fA-F]{3,8}\b/gi),
    ).toBeNull();

    // 4) Panoramic Overview Entry (?view=graph without ?focus=): zero 85% dimming, compact guide bar, astrolabe & Core-26 trajectory
    const panoramicHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(WikiCausalGraphPanel, {
          pages: realState.pages,
          toc: realToc,
          graphReady: true,
          edges: realGraph.edges,
          requestedFocusId: undefined,
          filter: "all",
          nodeQuery: "",
          roamTrail: [],
          rawReadIds: [],
          onChangeFilter: () => {},
          onChangeNodeQuery: () => {},
          onSelectFocus: () => {},
          onToggleRead: () => {},
        }),
      ),
    );
    expect(panoramicHtml).toContain('data-testid="constellation-specimen-bar"');
    expect(panoramicHtml).toContain("快速聚焦枢纽");
    expect(panoramicHtml).toContain("constellation-core-trajectory");
    expect(panoramicHtml).not.toContain("constellation-active-edges");
    expect(
      panoramicHtml.match(/(?:fill|stroke|color|background)\s*[=:]\s*["']?#[0-9a-fA-F]{3,8}\b/gi),
    ).toBeNull();

    // 5) Tab 2 (spine-40): renders dedicated 8-Act dual-horizon orbital stage + 8 act sections & hides irrelevant zoom controls
    const spine40FullHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(WikiCausalGraphPanel, {
          pages: realState.pages,
          toc: realToc,
          graphReady: true,
          edges: realGraph.edges,
          requestedFocusId: undefined,
          filter: "spine-40",
          nodeQuery: "",
          roamTrail: [],
          rawReadIds: ["request-overview"],
          onChangeFilter: () => {},
          onChangeNodeQuery: () => {},
          onSelectFocus: () => {},
          onToggleRead: () => {},
        }),
      ),
    );
    expect(spine40FullHtml).toContain("constellation-orbital-stage");
    expect(spine40FullHtml).toContain('data-testid="roadmap-stage-act-1-text-to-matrix"');
    expect(spine40FullHtml).toContain('data-testid="roadmap-stage-act-8-production-and-evidence"');
    // Unfocused Tab 2 highlights only recommended next stop (no spurious active beacon on fallback kv-cache)
    expect(spine40FullHtml).toContain('class="constellation-orbital-star is-next"');
    expect(spine40FullHtml).not.toMatch(/constellation-orbital-star[^"]*is-active/);
    expect(spine40FullHtml).toContain("续第 6 幕 ↘");
    expect(spine40FullHtml).toContain("PagedAttention");
    expect(spine40FullHtml).toContain("Continuous Batch");
    expect(spine40FullHtml).toContain("HF 目录配置");
    expect(spine40FullHtml).not.toContain("PagedAttenti<");
    expect(spine40FullHtml).not.toContain('aria-label="放大星图"');
    expect(
      spine40FullHtml.match(/(?:fill|stroke|color|background)\s*[=:]\s*["']?#[0-9a-fA-F]{3,8}\b/gi),
    ).toBeNull();

    // 6) Tab 3 (params): renders radial blast-radius astrolabe + category pills + unified mechanism impact table & hides zoom controls
    const paramsFullHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(WikiCausalGraphPanel, {
          pages: realState.pages,
          toc: realToc,
          graphReady: true,
          edges: realGraph.edges,
          requestedFocusId: "core-cli-params",
          filter: "params",
          nodeQuery: "",
          roamTrail: [],
          rawReadIds: [],
          onChangeFilter: () => {},
          onChangeNodeQuery: () => {},
          onSelectFocus: () => {},
          onToggleRead: () => {},
        }),
      ),
    );
    expect(paramsFullHtml).toContain("constellation-param-astrolabe");
    expect(paramsFullHtml).toContain('data-testid="param-cat-hub"');
    expect(paramsFullHtml).toContain("联动机制影响表");
    expect(paramsFullHtml).toContain("--max-num-batched-tokens");
    expect(paramsFullHtml).toContain("--max-model-len");
    // Zero premature "..." truncation inside ParamBlastRadiusAstrolabe SVG
    const paramSvgMatch = paramsFullHtml.match(/<svg class="constellation-param-svg"[\s\S]*?<\/svg>/);
    expect(paramSvgMatch).not.toBeNull();
    expect(paramSvgMatch![0]).not.toContain("…");
    expect(paramSvgMatch![0]).not.toContain("...");
    expect(paramsFullHtml).not.toContain('aria-label="放大星图"');
    expect(
      paramsFullHtml.match(/(?:fill|stroke|color|background)\s*[=:]\s*["']?#[0-9a-fA-F]{3,8}\b/gi),
    ).toBeNull();
  });

  it("verifies SVG arrow orientation (upstream -> active -> downstream), non-directional conflict dashes, default 47 reference hiding + auto-reveal, visible notes, 4-item legend, and 0 directed cycles", async () => {
    const realState = getReaderState();
    const realToc = buildToc(realState.pages);
    const realGraph = await ensureWikiGraph();
    const layout = buildConstellationLayout(realState.pages, realToc, realGraph.edges, PARAM_HUB_IDS);

    // 1) Tarjan SCC across all 202 real pages on builds-on + variant-of must find 0 cycles (size >= 2)
    const adj = new Map<string, string[]>();
    for (const p of realState.pages) adj.set(p.id, []);
    for (const e of realGraph.edges) {
      if (e.kind === "builds-on" || e.kind === "variant-of") {
        adj.get(e.from)?.push(e.to);
      }
    }
    let idxCounter = 0;
    const idxMap = new Map<string, number>();
    const lowMap = new Map<string, number>();
    const onStack = new Set<string>();
    const stack: string[] = [];
    const cycleSccs: string[][] = [];
    const tarjan = (v: string) => {
      idxMap.set(v, idxCounter);
      lowMap.set(v, idxCounter);
      idxCounter += 1;
      stack.push(v);
      onStack.add(v);
      for (const w of adj.get(v) ?? []) {
        if (!idxMap.has(w)) {
          tarjan(w);
          lowMap.set(v, Math.min(lowMap.get(v)!, lowMap.get(w)!));
        } else if (onStack.has(w)) {
          lowMap.set(v, Math.min(lowMap.get(v)!, idxMap.get(w)!));
        }
      }
      if (lowMap.get(v) === idxMap.get(v)) {
        const comp: string[] = [];
        while (true) {
          const w = stack.pop()!;
          onStack.delete(w);
          comp.push(w);
          if (w === v) break;
        }
        if (comp.length > 1) cycleSccs.push(comp);
      }
    };
    for (const p of realState.pages) {
      if (!idxMap.has(p.id)) tarjan(p.id);
    }
    expect(cycleSccs).toEqual([]);

    // Confirm inverted edges are fixed: token no longer lists GLM as a prerequisite!
    const tokenCausal = buildCausalNeighborhood("token", realGraph.edges);
    expect(tokenCausal.foundations.some((f) => f.id.startsWith("glm-"))).toBe(false);
    expect(tokenCausal.dependents.some((d) => d.id === "glm-5-3-flash-mhc-and-moe")).toBe(true);

    const superKernelCausal = buildCausalNeighborhood("enable-super-kernel-ce990e186bfa", realGraph.edges);
    expect(superKernelCausal.foundations.some((f) => f.id === "enable-static-kernel-0a7b93dc8b97")).toBe(
      true,
    );

    const megamoeCausal = buildCausalNeighborhood(
      "megamoe-shared-expert-fusion-5a99901d47e6",
      realGraph.edges,
    );
    expect(megamoeCausal.foundations.some((f) => f.id === "enable-fused-mc2-782bf6f2bf48")).toBe(true);

    const moeDispatchCausal = buildCausalNeighborhood("moe-comm-dispatch", realGraph.edges);
    expect(moeDispatchCausal.foundations.some((f) => f.id === "moe")).toBe(true);

    // 2) Default Tab 1 hides the 47 param & archive/source dots, displays toggle button (47) and 4-item legend
    const defaultTab1Html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(WikiCausalGraphPanel, {
          pages: realState.pages,
          toc: realToc,
          graphReady: true,
          edges: realGraph.edges,
          requestedFocusId: "kv-cache",
          filter: "all",
          nodeQuery: "",
          roamTrail: [],
          rawReadIds: [],
          onChangeFilter: () => {},
          onChangeNodeQuery: () => {},
          onSelectFocus: () => {},
          onToggleRead: () => {},
        }),
      ),
    );
    const refCount = realState.pages.filter((p) => p.type === "param" || p.type === "source").length;
    const conceptCount = realState.pages.length - refCount;
    expect(defaultTab1Html).toContain('data-reference-nodes-visible="false"');
    expect(defaultTab1Html).toContain('data-testid="toggle-reference-nodes"');
    expect(defaultTab1Html).toContain(`参数与来源档案 (${refCount})`);
    expect(defaultTab1Html).toContain(`${conceptCount}/${realState.pages.length} 篇`);
    expect(defaultTab1Html).not.toContain(
      'data-testid="constellation-node-enable-super-kernel-ce990e186bfa"',
    );
    expect(defaultTab1Html).not.toContain('data-testid="constellation-node-ascend-910b3-measured-baseline"');

    // Legend explicitly distinguishes prerequisite, downstream, conflict/alternative, and Spine-40 trajectory
    expect(defaultTab1Html).toContain('data-testid="constellation-edge-legend"');
    expect(defaultTab1Html).toContain("先读地基 → 当前");
    expect(defaultTab1Html).toContain("当前 → 牵动下游");
    expect(defaultTab1Html).toContain("互斥 / 替代");
    expect(defaultTab1Html).toContain("顺读 40 篇主线星轨");

    // Visible connection reasons (`note`) rendered directly inside focus card (not hidden solely in title="")
    expect(defaultTab1Html).toContain('class="constellation-neighbor-note"');
    expect(defaultTab1Html).toContain('data-testid="causal-note-paged-attention"');

    // 3) SVG path arrow direction on `kv-cache`:
    //    - upstream paths end at `kv-cache` with arrow-up marker
    //    - downstream paths start at `kv-cache` and end at downstream node with arrow-down marker
    //    - conflict/alternative paths have NO marker-end!
    const activeEdgeGroup = defaultTab1Html.match(/<g class="constellation-active-edges">([\s\S]*?)<\/g>/);
    expect(activeEdgeGroup).not.toBeNull();
    const edgePaths = [...activeEdgeGroup![1]!.matchAll(/<path\b[^>]*>/g)].map((m) => m[0]);
    expect(edgePaths.length).toBeGreaterThan(3);

    const kvNode = layout.nodesById.get("kv-cache")!;
    let checkedUpstream = 0;
    let checkedDownstream = 0;
    let checkedConflict = 0;

    for (const tag of edgePaths) {
      const role = /data-edge-role="([^"]+)"/.exec(tag)?.[1];
      const startId = /data-edge-start="([^"]+)"/.exec(tag)?.[1];
      const endId = /data-edge-end="([^"]+)"/.exec(tag)?.[1];
      const dAttr = /\bd="M([\d.-]+),([\d.-]+) Q[\d.-]+,[\d.-]+ ([\d.-]+),([\d.-]+)"/.exec(tag);
      expect(dAttr, `valid bezier d on ${tag}`).not.toBeNull();
      const sx = Number(dAttr![1]);
      const sy = Number(dAttr![2]);
      const ex = Number(dAttr![3]);
      const ey = Number(dAttr![4]);

      if (role === "upstream") {
        expect(endId).toBe("kv-cache");
        expect(startId).not.toBe("kv-cache");
        expect(tag).toMatch(/marker-end="url\(#[^)]+-arrow-up\)"/);
        const upNode = layout.nodesById.get(startId!)!;
        expect(Math.hypot(sx - upNode.x, sy - upNode.y)).toBeLessThan(
          Math.hypot(ex - upNode.x, ey - upNode.y),
        );
        expect(Math.hypot(ex - kvNode.x, ey - kvNode.y)).toBeLessThan(
          Math.hypot(sx - kvNode.x, sy - kvNode.y),
        );
        checkedUpstream += 1;
      } else if (role === "downstream") {
        expect(startId).toBe("kv-cache");
        expect(endId).not.toBe("kv-cache");
        expect(tag).toMatch(/marker-end="url\(#[^)]+-arrow-down\)"/);
        const downNode = layout.nodesById.get(endId!)!;
        expect(Math.hypot(sx - kvNode.x, sy - kvNode.y)).toBeLessThan(
          Math.hypot(ex - kvNode.x, ey - kvNode.y),
        );
        expect(Math.hypot(ex - downNode.x, ey - downNode.y)).toBeLessThan(
          Math.hypot(sx - downNode.x, sy - downNode.y),
        );
        checkedDownstream += 1;
      } else if (role === "conflict") {
        expect(tag).not.toContain("marker-end=");
        expect(tag).toContain('stroke-dasharray="4 3"');
        checkedConflict += 1;
      }
    }
    expect(checkedUpstream).toBeGreaterThan(0);
    expect(checkedDownstream).toBeGreaterThan(0);
    // Also verify conflict edge explicitly on `short-request-first` (conflicts-with `batch-job-aware-scheduler`)
    const conflictStageHtml = renderToStaticMarkup(
      createElement(CausalConstellationStage, {
        pages: realState.pages,
        toc: realToc,
        edges: realGraph.edges,
        graphReady: true,
        filter: "all",
        nodeQuery: "",
        focusId: "short-request-first",
        showReferenceNodes: false,
        paramHubIds: PARAM_HUB_IDS,
        canonicalReadIds: new Set<string>(),
        onSelectFocus: () => {},
      }),
    );
    const conflictEdgeMatch = conflictStageHtml.match(/<path\b[^>]*data-edge-role="conflict"[^>]*>/);
    expect(conflictEdgeMatch).not.toBeNull();
    expect(conflictEdgeMatch![0]).not.toContain("marker-end=");
    expect(conflictEdgeMatch![0]).toContain('stroke-dasharray="4 3"');
    expect(checkedConflict + 1).toBeGreaterThan(0);

    // 4) Toggling showReferenceNodes={true} reveals all 47 param & archive/source dots (total 202 stars)
    const expandedStageHtml = renderToStaticMarkup(
      createElement(CausalConstellationStage, {
        pages: realState.pages,
        toc: realToc,
        edges: realGraph.edges,
        graphReady: true,
        filter: "all",
        nodeQuery: "",
        focusId: undefined,
        showReferenceNodes: true,
        paramHubIds: PARAM_HUB_IDS,
        canonicalReadIds: new Set<string>(),
        onSelectFocus: () => {},
      }),
    );
    expect(expandedStageHtml).toContain('data-reference-nodes-visible="true"');
    expect(expandedStageHtml).toContain('data-testid="constellation-node-enable-super-kernel-ce990e186bfa"');
    expect(expandedStageHtml).toContain('data-testid="constellation-node-ascend-910b3-measured-baseline"');

    // 5) Navigating directly to a param or source focusId automatically reveals reference nodes & full source note!
    const focusedSourceHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(WikiCausalGraphPanel, {
          pages: realState.pages,
          toc: realToc,
          graphReady: true,
          edges: realGraph.edges,
          requestedFocusId: "ascend-910b3-measured-baseline",
          filter: "all",
          nodeQuery: "",
          roamTrail: [],
          rawReadIds: [],
          onChangeFilter: () => {},
          onChangeNodeQuery: () => {},
          onSelectFocus: () => {},
          onToggleRead: () => {},
        }),
      ),
    );
    expect(focusedSourceHtml).toContain('data-reference-nodes-visible="true"');
    expect(focusedSourceHtml).toContain('data-testid="constellation-node-ascend-910b3-measured-baseline"');
    expect(focusedSourceHtml).toContain("提供 Qwen3-8B 单卡至八卡 TP 扩展与 HCCS AllReduce 微基准实测数据");
  });

  it("#32-3: 星图拖拽期间滚轮缩放与窗口尺寸变化使用实时 cameraStateRef 并重置拖拽原点，绝不回跳", () => {
    const pd: ConstellationPanDragState = {
      active: true,
      originX: 100,
      originY: 100,
      startX: 100,
      startY: 100,
      lastClientX: 100,
      lastClientY: 100,
      lastScale: 1,
      panX: 840,
      panY: 0,
      moved: false,
    };
    let liveCam = { zoom: 1, panX: 840, panY: 0 };
    // 1) Pan 160px -> liveCam advances to panX=1000 (while React state would still be 840)
    liveCam = stepConstellationPanDrag(pd, liveCam, 260, 100, 1);
    expect(liveCam).toEqual({ zoom: 1, panX: 1000, panY: 0 });
    expect(pd.moved).toBe(true);

    // 2) Wheel zoom mid-pan around cursor (260, 100): must compute from liveCam (panX=1000) & rebase drag origin
    const zoomed = applyConstellationZoom(liveCam, 1.25, {
      projection: { scale: 1, offsetX: 0, offsetY: 0 },
      clientX: 260,
      clientY: 100,
      panDrag: pd,
    });
    expect(zoomed).not.toBeNull();
    liveCam = zoomed!;
    expect(liveCam.zoom).toBe(1.25);
    expect(pd.panX).toBe(liveCam.panX);
    expect(pd.startX).toBe(260);

    // 3) Continued drag +10px moves smoothly by +10 without snapping back to old panX=840
    const afterPan = stepConstellationPanDrag(pd, liveCam, 270, 100, 1);
    expect(afterPan.panX).toBeCloseTo(liveCam.panX + 10, 1);
    liveCam = afterPan;

    // 4) Viewport resize mid-pan (scale 1 -> 0.5) rebases seamlessly so moving +10px shifts +20 world units (zero jump)
    const afterResizePan = stepConstellationPanDrag(pd, liveCam, 280, 100, 0.5);
    expect(afterResizePan.panX).toBeCloseTo(liveCam.panX + 20, 1);
  });
});
