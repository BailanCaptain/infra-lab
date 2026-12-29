import { ArrowLeft, ArrowRight, BookOpen, ChevronDown, Network, PanelRight, Search, X } from "lucide-react";
import {
  type JSX,
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router";
import { fragmentId, headingSlug } from "../../content/wiki/anchors";
import { alignCalcLabels } from "../../content/wiki/CalcBlock";
import {
  ensurePage,
  ensurePageEvidence,
  findByAlias,
  getPage,
  getReaderState,
  subscribeReader,
} from "../../content/wiki/index";
import { workshopLink } from "../../content/wiki/labLearningIntent";
import { pageDisplayTitle, pageShortTitle, splitPageTitle } from "../../content/wiki/param-display";
import { getReadingStopContext, type ReadingStopContext } from "../../content/wiki/reading-paths";
import {
  type CompiledNode,
  parseRawRef,
  parseRepoRef,
  type RegistryEntry,
  resolveCanonicalPageId,
} from "../../content/wiki/refs";
import { groupRelations, prerequisiteRelations } from "../../content/wiki/relations";
import { EvidenceBadge, Term } from "../../content/wiki/Term";
import { buildToc, type TocPart } from "../../content/wiki/toc";
import { wikiTargetVersion } from "../../content/wiki/versionWindow";
import type { AscendKnobSpec, resolveKnobLifecycle } from "../../sim/knobs/types";
import { useWikiAssistant } from "../wiki/assistant-context";
import {
  CompiledHastView,
  createWikiMarkdownComponents,
  DiagramEvidenceContext,
  DiagramPageContext,
  DiagramSnapshot,
  hrefOfSource,
} from "../wiki/CompiledHastView";
import type { PendingChatAttachment } from "../wiki/chat-controller";
import { DockStageProvider, useOptionalDockStage } from "../wiki/dockStageContext";
import {
  clearHighlight,
  getHighlight,
  matchProbeSymbol,
  publishHighlight,
  subscribeHighlight,
} from "../wiki/highlightBus";
import { resolveLabSpecimenVariant } from "../wiki/labSpecimenVariant";
import { hasPageToc, type PageHeading, PageTocSide, readHeadings } from "../wiki/PageToc";
import { isMainOnlyParamPage, loadParamVersionCatalog } from "../wiki/paramVersion";
import { requestOpenQuickSearch } from "../wiki/quickSearchEvents";
import { ReaderResizeHandle } from "../wiki/ReaderResizeHandle";
import { ReadingPathExitSignpost, ReadingPathRibbon, type ReadingTitleOf } from "../wiki/ReadingPathSignpost";
import { markPageRead, setLastReadPageId } from "../wiki/readingProgressStore";
import { isOfflineAskMode, WikiAskDock } from "../wiki/WikiAskDock";
import { canonicalWikiRedirectTarget, expandAncestorDetails, scrollToWikiFragment } from "../wiki/WikiLink";
import { WikiSelectionToolbar } from "../wiki/WikiSelectionToolbar";
import "katex/dist/katex.min.css";
import "../../design/tools.css";
import "../../design/wiki.css";

const LazyWikiCausalGraphView = lazy(async () => ({
  default: (await import("../wiki/WikiCausalGraphView")).WikiCausalGraphView,
}));

const LazyLabSpecimen = lazy(async () => ({
  default: (await import("../wiki/LabSpecimen")).LabSpecimen,
}));

/** 去掉 `scheduler_config.` / `ascend_compilation_config.` 等父路径后的叶子参数名 */
function knobLeafName(spec: AscendKnobSpec): string {
  return (spec.jsonPath ?? spec.name).split(".").at(-1) ?? spec.name;
}

type KnobCatalogModule = {
  readonly ASCEND_KNOB_CATALOG: readonly AscendKnobSpec[];
  readonly resolveKnobLifecycle: typeof resolveKnobLifecycle;
};

let resolvedKnobModule: KnobCatalogModule | undefined;
let resolvedKnobLeafCounts: Map<string, number> | undefined;
let knobModuleTask: Promise<KnobCatalogModule> | undefined;

function loadKnobCatalogModule(): Promise<KnobCatalogModule> {
  if (resolvedKnobModule) return Promise.resolve(resolvedKnobModule);
  if (!knobModuleTask) {
    knobModuleTask = Promise.all([
      import("../../sim/knobs/ascendKnobCatalog"),
      import("../../sim/knobs/types"),
      loadParamVersionCatalog(),
    ]).then(([catalogMod, typesMod]) => {
      const counts = new Map<string, number>();
      for (const spec of catalogMod.ASCEND_KNOB_CATALOG) {
        const leaf = knobLeafName(spec);
        counts.set(leaf, (counts.get(leaf) ?? 0) + 1);
      }
      resolvedKnobLeafCounts = counts;
      resolvedKnobModule = {
        ASCEND_KNOB_CATALOG: catalogMod.ASCEND_KNOB_CATALOG,
        resolveKnobLifecycle: typesMod.resolveKnobLifecycle,
      };
      return resolvedKnobModule;
    });
  }
  return knobModuleTask;
}

if (import.meta.env.MODE === "test") {
  await loadKnobCatalogModule();
}

export { canonicalWikiRedirectTarget } from "../wiki/WikiLink";

/** 与 scripts/wiki/build.ts 的显示名保持一致；漏一个页型会把原始字符串印在页面上 */
/** seeds 里的分支名 → 页头上给读者看的版本名：`releases/v0.26.0rc` → `v0.26.0rc` */
const versionLabel = (ref: string) =>
  ref === "rfork:main" ? "RFork 工作版" : ref.replace(/^releases\//, "");
/** 发布分支按版本号从旧到新，开发主线 main 放最后 */
const versionOrder = (refs: string[]) =>
  [...refs].sort(
    (a, b) => Number(a === "main") - Number(b === "main") || a.localeCompare(b, "en", { numeric: true }),
  );

const TYPE_LABEL: Record<string, string> = {
  concept: "概念",
  feature: "特性",
  param: "参数",
  source: "来源",
  pr: "PR",
};

interface FallbackMarkdownProps {
  body: string;
  page: Pick<RegistryEntry, "id" | "legacyAnchors" | "sources">;
  onOpenSource?: ((sourceIndex: number, trigger: HTMLElement | null) => void) | undefined;
  onRendered?: (() => void) | undefined;
}

type FallbackMarkdownComponent = (props: FallbackMarkdownProps) => JSX.Element;

let resolvedFallbackMarkdown: FallbackMarkdownComponent | undefined;
let fallbackMarkdownTask: Promise<{ default: FallbackMarkdownComponent }> | undefined;

function loadFallbackMarkdown() {
  if (!fallbackMarkdownTask) {
    fallbackMarkdownTask = Promise.all([
      import("react-markdown"),
      import("../../content/wiki/markdown"),
    ]).then(([{ default: ReactMarkdown }, { WIKI_REMARK_PLUGINS, createWikiRehypePlugins }]) => {
      const FallbackMarkdown: FallbackMarkdownComponent = ({ body, page, onOpenSource, onRendered }) => {
        // biome-ignore lint/correctness/useExhaustiveDependencies: body 与 page 变化时通知 Article 重测目录与锚点
        useLayoutEffect(() => {
          onRendered?.();
        }, [body, page, onRendered]);
        return (
          <ReactMarkdown
            remarkPlugins={WIKI_REMARK_PLUGINS}
            rehypePlugins={createWikiRehypePlugins(page.legacyAnchors)}
            components={createWikiMarkdownComponents(page, onOpenSource) as never}
          >
            {body}
          </ReactMarkdown>
        );
      };
      resolvedFallbackMarkdown = FallbackMarkdown;
      return { default: FallbackMarkdown };
    });
  }
  return fallbackMarkdownTask;
}

const LazyFallbackMarkdown = lazy(loadFallbackMarkdown);

if (import.meta.env.MODE === "test") {
  void loadFallbackMarkdown();
}

/**
 * 左侧目录激活项滚动计算：
 * - 条目已在目录容器可视区内时严格保持原 `scrollTop`（零位移，点击目录切页绝不跳回顶部或抖动）；
 * - 外部路由跳转到目录外远处条目时，仅调整目录自身 `scrollTop` 滚入可视区，绝不调用会污染 `window` 的 `scrollIntoView`。
 */
export function computeTocScrollTopAfterActivate(params: {
  scrollTop: number;
  navTop: number;
  navBottom: number;
  itemTop: number;
  itemBottom: number;
  padding?: number;
}): number {
  const { scrollTop, navTop, navBottom, itemTop, itemBottom } = params;
  const navHeight = navBottom - navTop;
  const itemHeight = itemBottom - itemTop;
  if (navHeight <= 0) return scrollTop;
  if (itemTop >= navTop && itemBottom <= navBottom) {
    return scrollTop;
  }
  const pad = Math.min(params.padding ?? 24, Math.max(0, (navHeight - itemHeight) / 2));
  if (itemTop < navTop) {
    return Math.max(0, scrollTop - (navTop + pad - itemTop));
  }
  return Math.max(0, scrollTop + (itemBottom - (navBottom - pad)));
}

export interface PageKnobRadarTarget {
  readonly to: string;
  readonly knobId: string;
  readonly knobName: string;
}

type KnobRadarPage = Pick<RegistryEntry, "id" | "type" | "title" | "aliases" | "verified"> & {
  readonly summary?: string | undefined;
};

/** 参数页标题或别名是否精确指向该旋钮：完整名 / JSON 路径 / CLI 旗标，或目录内唯一的 snake_case 叶子名 */
function knobMatchesPageNames(
  spec: AscendKnobSpec,
  names: ReadonlySet<string>,
  leafCounts: ReadonlyMap<string, number>,
): boolean {
  if (names.has(spec.name)) return true;
  if (spec.jsonPath && names.has(spec.jsonPath)) return true;
  if (spec.cliFlag && names.has(spec.cliFlag)) return true;
  const leaf = knobLeafName(spec);
  return leaf.includes("_") && leafCounts.get(leaf) === 1 && names.has(leaf);
}

const isRetiredKnob = (spec: AscendKnobSpec, resolveLifecycle: typeof resolveKnobLifecycle) =>
  resolveLifecycle(spec, "v0.34.0") === "retired-trap" && resolveLifecycle(spec, "main") === "retired-trap";

/**
 * 正式参数页 → 推理工作台的反向深链。
 * - 只对 `type: "param"` 的参数页生效：`cann-hccl`、`ascend-config-system` 等概念大页挂着多个旋钮，不能绑到页头；
 * - 优先取 `wikiPageId` 指向本页的旋钮；多个时按「名字对上页标题 > 对上别名 > 未退役」排序，
 *   同一参数的旧环境变量常被列为别名，标题才是本页参数本身；
 *   没有 `wikiPageId` 命中时，再按参数名精确匹配标题或别名；
 * - 显式传递执行版本，按目录和旋钮的支持范围选择 main。
 */
export function resolvePageKnobRadarTarget(page: KnobRadarPage): PageKnobRadarTarget | null {
  if (page.type !== "param") return null;
  if (!resolvedKnobModule || !resolvedKnobLeafCounts) return null;
  const { ASCEND_KNOB_CATALOG: catalog, resolveKnobLifecycle: resolveLifecycle } = resolvedKnobModule;
  const leafCounts = resolvedKnobLeafCounts;
  const titleOnly = new Set([page.title]);
  const names = new Set([page.title, ...page.aliases]);
  const byPage = catalog.filter((spec) => spec.wikiPageId === page.id);
  const rank = (spec: AscendKnobSpec) =>
    (knobMatchesPageNames(spec, titleOnly, leafCounts) ? 4 : 0) +
    (knobMatchesPageNames(spec, names, leafCounts) ? 2 : 0) +
    (isRetiredKnob(spec, resolveLifecycle) ? 0 : 1);
  const spec =
    byPage.length > 0
      ? byPage.reduce((best, candidate) => (rank(candidate) > rank(best) ? candidate : best))
      : catalog.find((candidate) => knobMatchesPageNames(candidate, names, leafCounts));
  if (!spec) return null;
  const params = new URLSearchParams();
  params.set("fromPage", page.id);
  params.set("knob", spec.id);
  const mainOnlyPage = isMainOnlyParamPage(page);
  params.set("ver", mainOnlyPage || resolveLifecycle(spec, "v0.34.0") === "main-only" ? "main" : "v0.34.0");
  return { to: `/tools?${params.toString()}`, knobId: spec.id, knobName: spec.name };
}

/**
 * 从全库快捷搜索（Ctrl+K）进入一篇知识页时，若命中的关键词/符号仅出现在默认折叠的
 * `## 对照源码`（`details.wiki-source-check`）内而未出现在主正文/标题/摘要中，
 * 自动展开该折叠区并返回首个命中元素以供滚动定位。
 */
export function expandSourceSectionForSearchQuery(
  container: HTMLElement,
  rawQuery: string,
  pageMeta?: { readonly title?: string | undefined; readonly summary?: string | undefined },
): HTMLElement | null {
  const q = rawQuery.trim().toLowerCase();
  if (q.length < 2) return null;
  const details = container.querySelector<HTMLDetailsElement>("details.wiki-source-check");
  if (!details) return null;

  const metaHay = `${pageMeta?.title ?? ""} ${pageMeta?.summary ?? ""}`.toLowerCase();
  const visibleParts: string[] = [metaHay];
  for (const child of Array.from(container.children)) {
    if (child === details || child.classList.contains("wiki-sources")) continue;
    visibleParts.push((child.textContent ?? "").toLowerCase());
  }
  const visibleHay = visibleParts.join("\n");
  const detailsBody = details.querySelector<HTMLElement>(".wiki-source-check-body") ?? details;
  const detailsHay = (detailsBody.textContent ?? "").toLowerCase();
  if (!detailsHay) return null;

  const tokens = [
    ...new Set(
      (q.match(/[a-z0-9_./:-]{3,}|[\u3400-\u9fff]{2,}/gi) ?? [])
        .map((t) => t.toLowerCase())
        .filter((t) => t.length >= 2),
    ),
  ];

  const exactInVisible = visibleHay.includes(q);
  const exactInDetails = detailsHay.includes(q);
  let matchedByQuery = false;
  if (exactInVisible) return null;
  if (exactInDetails) {
    matchedByQuery = true;
  } else if (tokens.length > 0) {
    const allInVisible = tokens.every((t) => visibleHay.includes(t));
    if (allInVisible) return null;
    const allInDetails = tokens.every((t) => detailsHay.includes(t));
    const distinctCodeToken = tokens.find((t) => /[_\-/.:]|\d/.test(t) && t.length >= 4);
    const codeOnlyInDetails = Boolean(
      distinctCodeToken && !visibleHay.includes(distinctCodeToken) && detailsHay.includes(distinctCodeToken),
    );
    matchedByQuery = allInDetails || codeOnlyInDetails;
  }
  if (!matchedByQuery) return null;

  details.open = true;
  const candidates = detailsBody.querySelectorAll<HTMLElement>("h3, h4, tr, li, p, pre, code");
  for (const node of candidates) {
    const text = (node.textContent ?? "").toLowerCase();
    if (!text) continue;
    if (exactInDetails ? text.includes(q) : tokens.every((t) => text.includes(t))) {
      return node;
    }
  }
  if (!exactInDetails) {
    for (const node of candidates) {
      const text = (node.textContent ?? "").toLowerCase();
      if (tokens.some((t) => text.includes(t))) return node;
    }
  }
  return details.querySelector<HTMLElement>("h2") ?? details;
}

export function WikiPage() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { pages, directoryPages, revision, liveSyncEpoch, mode, diagrams, skipped } = useSyncExternalStore(
    subscribeReader,
    getReaderState,
    getReaderState,
  );
  const stableDirectoryPages = directoryPages ?? pages;
  const isRetiredGuideRoute = id === "learning-guide";
  const canonicalId =
    id && !isRetiredGuideRoute ? resolveCanonicalPageId(stableDirectoryPages, id, skipped) : undefined;
  const activeId = isRetiredGuideRoute ? undefined : (canonicalId ?? id);
  useLayoutEffect(() => {
    if (isRetiredGuideRoute) return;
    const target = canonicalWikiRedirectTarget(id, canonicalId, location);
    if (target) navigate(target, { replace: true });
  }, [id, isRetiredGuideRoute, canonicalId, location, navigate]);
  const assistant = useWikiAssistant();
  const {
    panel,
    setPanel,
    backendAvailable,
    snapshotError,
    openChat,
    openEvidence,
    evidenceController,
    registerWikiHost,
    setPendingAttachment,
  } = assistant;
  const closePanelOnDock = useCallback(() => {
    if (panel !== "closed") setPanel("closed");
  }, [panel, setPanel]);

  return (
    <DockStageProvider pageId={activeId} onWillDock={closePanelOnDock}>
      <WikiPageInner
        id={id}
        activeId={activeId}
        canonicalId={canonicalId}
        isRetiredGuideRoute={isRetiredGuideRoute}
        location={location}
        pages={pages}
        directoryPages={stableDirectoryPages}
        revision={revision}
        liveSyncEpoch={liveSyncEpoch}
        mode={mode}
        diagrams={diagrams}
        skipped={skipped}
        panel={panel}
        backendAvailable={backendAvailable}
        snapshotError={snapshotError}
        openChat={openChat}
        openEvidence={openEvidence}
        setPendingAttachment={setPendingAttachment}
        evidenceController={evidenceController}
        registerWikiHost={registerWikiHost}
      />
    </DockStageProvider>
  );
}

const WikiDirectoryTocList = memo(function WikiDirectoryTocList({
  toc,
  matchingIds,
  query,
  activeId,
  expandedGroups,
  setGroupOpen,
  prefetchPage,
  tocNav,
  tocPinnedScrollRef,
}: {
  readonly toc: readonly TocPart<RegistryEntry>[];
  readonly matchingIds: ReadonlySet<string> | null;
  readonly query: string;
  readonly activeId: string | undefined;
  readonly expandedGroups: ReadonlySet<string>;
  readonly setGroupOpen: (groupId: string, open: boolean) => void;
  readonly prefetchPage: (targetId: string | undefined) => void;
  readonly tocNav: { current: HTMLElement | null };
  readonly tocPinnedScrollRef: { current: { readonly targetId: string; readonly scrollTop: number } | null };
}) {
  return (
    <>
      {toc.map((part, i) => {
        const sections = matchingIds
          ? part.sections
              .map((section) => ({
                ...section,
                pages: section.pages.filter((p) => matchingIds.has(p.id)),
              }))
              .filter((section) => section.pages.length)
          : part.sections;
        const count = sections.reduce((n, s) => n + s.pages.length, 0);
        if (!count) return null;
        const body = sections.map((section) => (
          <section key={section.title} className="wiki-toc-group">
            {section.title && <h3 className="wiki-toc-section">{section.title}</h3>}
            <ul>
              {section.pages.map((p) => {
                const { lead, hook } = splitPageTitle(p);
                return (
                  <li key={p.id}>
                    <Link
                      className={p.id === activeId ? "is-active" : undefined}
                      aria-current={p.id === activeId ? "page" : undefined}
                      title={pageDisplayTitle(p)}
                      to={`/wiki/${p.id}`}
                      onMouseEnter={() => prefetchPage(p.id)}
                      onFocus={() => prefetchPage(p.id)}
                      onPointerDown={(event) => {
                        if (
                          event.button === 0 &&
                          !event.metaKey &&
                          !event.ctrlKey &&
                          !event.shiftKey &&
                          !event.altKey &&
                          tocNav.current
                        ) {
                          tocPinnedScrollRef.current = {
                            targetId: p.id,
                            scrollTop: tocNav.current.scrollTop,
                          };
                        }
                      }}
                    >
                      <span className="wiki-toc-link-text">
                        <span className="wiki-toc-link-lead">{lead}</span>
                        {hook && <span className="wiki-toc-link-hook">：{hook}</span>}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ));
        const head = (
          <>
            <span className="wiki-toc-chapter">{String(i + 1).padStart(2, "0")}</span>
            <span className="wiki-toc-title">{part.title}</span>
            <small className="wiki-toc-count">{count}</small>
          </>
        );
        return (
          <details
            // 搜索时全部展开；进出搜索重挂一次，让 DOM 回到受控的展开状态
            key={`${part.id}-${!!query}`}
            className="wiki-toc-part"
            data-testid={`toc-${part.id}`}
            open={!!query || expandedGroups.has(part.id)}
            onToggle={(event) => {
              if (!query) setGroupOpen(part.id, event.currentTarget.open);
            }}
          >
            <summary className="wiki-toc-part-head" title={part.blurb}>
              {head}
            </summary>
            {body}
          </details>
        );
      })}
    </>
  );
});

function WikiPageInner({
  id,
  activeId,
  canonicalId,
  isRetiredGuideRoute,
  location,
  pages,
  directoryPages,
  revision,
  liveSyncEpoch,
  mode,
  diagrams,
  skipped,
  panel,
  backendAvailable,
  snapshotError,
  openChat,
  openEvidence,
  setPendingAttachment,
  evidenceController,
  registerWikiHost,
}: {
  id: string | undefined;
  activeId: string | undefined;
  canonicalId: string | undefined;
  isRetiredGuideRoute: boolean;
  location: ReturnType<typeof useLocation>;
  pages: RegistryEntry[];
  directoryPages: readonly RegistryEntry[];
  revision: string;
  liveSyncEpoch: number;
  mode: "build" | "local";
  diagrams: Map<string, string>;
  skipped: ReadonlySet<string>;
  panel: ReturnType<typeof useWikiAssistant>["panel"];
  backendAvailable: ReturnType<typeof useWikiAssistant>["backendAvailable"];
  snapshotError: string;
  openChat: ReturnType<typeof useWikiAssistant>["openChat"];
  openEvidence: ReturnType<typeof useWikiAssistant>["openEvidence"];
  setPendingAttachment: ReturnType<typeof useWikiAssistant>["setPendingAttachment"];
  evidenceController: ReturnType<typeof useWikiAssistant>["evidenceController"];
  registerWikiHost: ReturnType<typeof useWikiAssistant>["registerWikiHost"];
}) {
  const dockStage = useOptionalDockStage();
  const undockStage = dockStage?.undock;
  const isDocked = Boolean(dockStage?.docked);
  const [articleHeadings, setArticleHeadings] = useState<PageHeading[]>([]);
  useEffect(() => {
    if (panel !== "closed" && isDocked) {
      undockStage?.();
    }
  }, [panel, isDocked, undockStage]);
  const [directoryQuery, setDirectoryQuery] = useState("");
  const [pageError, setPageError] = useState("");
  const rawPage = activeId ? getPage(activeId) : undefined;
  const knownPage = Boolean(canonicalId);
  const lastLoadedPageRef = useRef<typeof rawPage>(undefined);
  if (!id || !knownPage) {
    lastLoadedPageRef.current = undefined;
  } else if (rawPage) {
    lastLoadedPageRef.current = rawPage;
  }
  const isTransitioningPage = Boolean(id && !rawPage && knownPage && !pageError && lastLoadedPageRef.current);
  const page = rawPage ?? (isTransitioningPage ? lastLoadedPageRef.current : undefined);
  const displayPageId = page?.fm.id ?? activeId;
  const prevDisplayPageIdRef = useRef<string | undefined>(displayPageId);
  const prevSyncEpochRef = useRef<number>(liveSyncEpoch);
  useEffect(() => {
    const prevId = prevDisplayPageIdRef.current;
    prevDisplayPageIdRef.current = displayPageId;
    const syncAdvanced = prevSyncEpochRef.current !== liveSyncEpoch;
    prevSyncEpochRef.current = liveSyncEpoch;
    if (syncAdvanced) {
      evidenceController.invalidateFallback(revision);
    }
    if (!displayPageId) return;
    const ev = evidenceController.getState();
    // Only reset/re-sync evidence when actively switching between two Wiki articles or when revision changes,
    // so pins opened on /wiki or other routes persist smoothly across route transitions.
    if (ev.pageId === displayPageId || (prevId && prevId !== displayPageId)) {
      evidenceController.syncContext(displayPageId, revision);
    }
  }, [displayPageId, revision, liveSyncEpoch, evidenceController]);
  const openSourceEvidence = useCallback(
    (sourceIndex: number, trigger: HTMLElement | null) => {
      if (!displayPageId) return;
      openEvidence(trigger);
      void evidenceController.openForSource(displayPageId, revision, sourceIndex);
    },
    [displayPageId, revision, evidenceController, openEvidence],
  );
  const openDiagramRef = useRef<(diagramId: string, trigger: HTMLElement | null) => void>(() => {});
  openDiagramRef.current = (diagramId: string, trigger: HTMLElement | null) => {
    if (!displayPageId) return;
    openEvidence(trigger);
    const probe = getHighlight();
    if (probe?.diagramId === diagramId && typeof probe.pinIndex === "number") {
      void evidenceController.openForDiagram(displayPageId, revision, diagramId, probe.pinIndex);
      return;
    }
    if (probe?.symbol) {
      const targetSymbol = probe.symbol;
      void ensurePageEvidence(displayPageId)
        .then((pack) => {
          const group = pack.diagrams.find((d) => d.diagramId === diagramId);
          const matched = group?.pins.find((pin) =>
            pin.symbols.some((sym) => matchProbeSymbol(sym, targetSymbol)),
          );
          return evidenceController.openForDiagram(
            displayPageId,
            revision,
            diagramId,
            matched?.pinIndex ?? 0,
          );
        })
        .catch(() => evidenceController.openForDiagram(displayPageId, revision, diagramId, 0));
      return;
    }
    void evidenceController.openForDiagram(displayPageId, revision, diagramId, 0);
  };
  const openDiagramEvidence = useCallback((diagramId: string, trigger: HTMLElement | null) => {
    openDiagramRef.current(diagramId, trigger);
  }, []);
  const handleOpenPageEvidence = useCallback(
    (trigger?: HTMLElement | null) => {
      if (displayPageId) {
        openEvidence(trigger);
        void evidenceController.openForSource(displayPageId, revision, 0);
      } else {
        openEvidence(trigger);
      }
    },
    [displayPageId, revision, evidenceController, openEvidence],
  );
  const handleAskSelection = useCallback(
    (payload: {
      quote: string;
      sectionTitle: string;
      citationTitle: string;
      sourceIndex: number;
      attachment: NonNullable<Parameters<NonNullable<typeof setPendingAttachment>>[0]>;
      trigger: HTMLElement | null;
    }) => {
      if (isOfflineAskMode(backendAvailable, mode)) {
        setPendingAttachment?.(payload.attachment);
        if (displayPageId && page && page.fm.sources.length > 0) {
          openSourceEvidence(payload.sourceIndex, payload.trigger);
        } else {
          openEvidence(payload.trigger);
        }
        return;
      }
      openChat({ pendingAttachment: payload.attachment, trigger: payload.trigger });
    },
    [
      backendAvailable,
      mode,
      setPendingAttachment,
      displayPageId,
      page,
      openSourceEvidence,
      openEvidence,
      openChat,
    ],
  );
  useLayoutEffect(
    () =>
      registerWikiHost({
        currentId: displayPageId,
        evidenceController,
      }),
    [displayPageId, evidenceController, registerWikiHost],
  );
  const toc = useMemo(() => buildToc([...directoryPages]), [directoryPages]);
  const query = directoryQuery.trim().toLocaleLowerCase();
  const matchingIds = useMemo(() => {
    if (!query) return null;
    return new Set(
      directoryPages
        .filter((p) =>
          [
            p.id,
            p.file,
            p.title,
            pageDisplayTitle(p),
            pageShortTitle(p),
            ...(p.legacyIds ?? []),
            ...p.aliases,
          ].some((name) => name.toLocaleLowerCase().includes(query)),
        )
        .map((p) => p.id),
    );
  }, [directoryPages, query]);
  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const isGraphView = (!id || isRetiredGuideRoute) && searchParams.get("view") === "graph";
  const shouldRedirectToHomeToc = (!id || isRetiredGuideRoute) && !isGraphView;
  const graphFocusParam = searchParams.get("focus") ?? undefined;
  const rawGraphMode = searchParams.get("mode");
  const graphModeParam =
    rawGraphMode === "spine-40" || rawGraphMode === "all" || rawGraphMode === "params"
      ? rawGraphMode
      : undefined;
  const tocRedirectTo = useMemo(() => {
    const params = new URLSearchParams();
    params.set("section", "toc");
    if (graphModeParam) params.set("mode", graphModeParam);
    if (graphFocusParam) params.set("focus", graphFocusParam);
    return `/?${params.toString()}`;
  }, [graphModeParam, graphFocusParam]);
  const autoMarkedRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!canonicalId || rawPage?.fm.id !== canonicalId) {
      if (!id) autoMarkedRef.current = undefined;
      return;
    }
    if (autoMarkedRef.current === canonicalId) return;
    autoMarkedRef.current = canonicalId;
    markPageRead(canonicalId, pages, skipped);
    setLastReadPageId(canonicalId, pages, skipped);
  }, [id, canonicalId, rawPage?.fm.id, pages, skipped]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: A new snapshot or live reconnect epoch must retry the external page loader.
  useEffect(() => {
    setPageError("");
    if (!activeId) return;
    let live = true;
    void ensurePage(activeId).catch((error: Error) => {
      if (live) setPageError(error.message);
    });
    return () => {
      live = false;
    };
  }, [activeId, revision, liveSyncEpoch]);
  const prefetchPage = useCallback((targetId: string | undefined) => {
    if (!targetId) return;
    void ensurePage(targetId, { silent: true }).catch(() => {});
  }, []);
  const prewarmCurrentEvidence = useCallback(() => {
    if (!activeId) return;
    void ensurePageEvidence(activeId).catch(() => {});
  }, [activeId]);
  const activePart = useMemo(
    () =>
      toc.find((part) => part.sections.some((section) => section.pages.some((p) => p.id === displayPageId))),
    [toc, displayPageId],
  );
  const activeSection = useMemo(
    () => activePart?.sections.find((section) => section.pages.some((p) => p.id === displayPageId)),
    [activePart, displayPageId],
  );
  const orderedPages = useMemo(
    () => toc.flatMap((part) => part.sections.flatMap((section) => section.pages)),
    [toc],
  );
  const currentIndex = useMemo(
    () => orderedPages.findIndex((p) => p.id === displayPageId),
    [orderedPages, displayPageId],
  );
  // 八幕 40 篇顺读主干（入口 B）与上方 213 篇图鉴翻页正交：只在主干站点上叠加上下文条与唯一出口路标。
  const readingContext = useMemo(
    () => (displayPageId ? getReadingStopContext(displayPageId) : undefined),
    [displayPageId],
  );
  const readingTitleOf = useMemo(() => {
    const byId = new Map(directoryPages.map((p) => [p.id, pageShortTitle(p)]));
    return (pageId: string) => byId.get(pageId) ?? pageId;
  }, [directoryPages]);

  // 左侧目录各分组的展开状态放在这一层：换页不重挂目录，读者手动展开/收起的分组都保留。
  // 每换到一页（或目录数据到位），当前页所在分组补成展开；首页展开「指南」。
  const tocActivePart = useMemo(
    () => toc.find((part) => part.sections.some((section) => section.pages.some((p) => p.id === activeId))),
    [toc, activeId],
  );
  const autoGroup = tocActivePart?.id ?? (activeId ? undefined : "models");
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const [autoOpenedFor, setAutoOpenedFor] = useState<string>();
  const autoKey = `${activeId ?? ""}|${autoGroup ?? ""}`;
  if (autoKey !== autoOpenedFor) {
    setAutoOpenedFor(autoKey);
    if (autoGroup && !expandedGroups.has(autoGroup))
      setExpandedGroups(new Set(expandedGroups).add(autoGroup));
  }
  const setGroupOpen = useCallback(
    (groupId: string, open: boolean) =>
      setExpandedGroups((groups) => {
        if (groups.has(groupId) === open) return groups;
        const next = new Set(groups);
        if (open) next.add(groupId);
        else next.delete(groupId);
        return next;
      }),
    [],
  );

  // 换页后：仅当目录激活项不在目录容器可视范围时调整目录自身 scrollTop（严禁调用 Element.scrollIntoView
  // 污染 window 滚动或重置用户在左栏内的当前滚动位置），焦点移到正文（首次进入不抢焦点）
  const tocNav = useRef<HTMLElement>(null);
  const tocPinnedScrollRef = useRef<{ readonly targetId: string; readonly scrollTop: number } | null>(null);
  const shownId = useRef(activeId);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tocActivePart?.id 确保目录分组首次挂载展开后亦同步校正可视范围
  useLayoutEffect(() => {
    const nav = tocNav.current;
    const pinned = tocPinnedScrollRef.current;
    tocPinnedScrollRef.current = null;
    if (nav) {
      if (pinned && pinned.targetId === activeId) {
        nav.scrollTop = pinned.scrollTop;
      } else {
        const activeLink = nav.querySelector<HTMLElement>(".wiki-toc-group a.is-active");
        if (activeLink) {
          const navRect = nav.getBoundingClientRect();
          const stickySearch = nav.querySelector<HTMLElement>(".wiki-toc-search");
          const visibleTop = stickySearch
            ? Math.max(navRect.top, stickySearch.getBoundingClientRect().bottom)
            : navRect.top;
          const linkRect = activeLink.getBoundingClientRect();
          const nextScrollTop = computeTocScrollTopAfterActivate({
            scrollTop: nav.scrollTop,
            navTop: visibleTop,
            navBottom: navRect.bottom,
            itemTop: linkRect.top,
            itemBottom: linkRect.bottom,
          });
          if (nextScrollTop !== nav.scrollTop) {
            nav.scrollTop = nextScrollTop;
          }
        }
      }
    }
    if (shownId.current === activeId) return;
    shownId.current = activeId;
    document.getElementById("main-content")?.focus({ preventScroll: true });
  }, [activeId, tocActivePart?.id]);

  const activeDisplayTitle = rawPage
    ? pageDisplayTitle(rawPage.fm)
    : page
      ? pageDisplayTitle(page.fm)
      : undefined;
  useEffect(() => {
    if (shouldRedirectToHomeToc) return;
    document.title = `${activeDisplayTitle ?? "大模型推理"} · AI Infra`;
  }, [activeDisplayTitle, shouldRedirectToHomeToc]);

  const h2Sections = useMemo(
    () => articleHeadings.filter((h) => h.level === 2).slice(0, 8),
    [articleHeadings],
  );
  const hasDockableTargets = (dockStage?.targets.length ?? 0) > 0;

  if (shouldRedirectToHomeToc) {
    return <Navigate to={tocRedirectTo} replace />;
  }

  return (
    <div className="reader-content">
      <div className={`wiki-shell is-panel-${panel}${isDocked ? " is-docked" : ""}`}>
        <aside className="reader-directory" aria-label="知识库主题目录">
          {isDocked && (
            <nav className="wiki-toc-mini-rail" aria-label="分屏章节快捷锚点">
              <button
                type="button"
                className="wiki-toc-mini-btn is-expand"
                data-testid="wiki-dock-exit-rail"
                title="退出分屏实验台并展开目录 (⌘\)"
                aria-label="退出分屏实验台并展开目录"
                onClick={() => dockStage?.undock()}
              >
                ⇥
              </button>
              <button
                type="button"
                className="wiki-toc-mini-btn"
                title="全库检索 (⌘K)"
                aria-label="全库检索"
                onClick={(event) => requestOpenQuickSearch({ origin: event.currentTarget })}
              >
                <Search size={13} aria-hidden="true" />
              </button>
              <span className="wiki-toc-mini-sep" aria-hidden="true" />
              {h2Sections.map((h, idx) => (
                <button
                  key={h.id}
                  type="button"
                  className="wiki-toc-mini-btn"
                  title={h.text}
                  onClick={() => scrollToWikiFragment(`#${h.id}`)}
                >
                  {String(idx + 1).padStart(2, "0")}
                </button>
              ))}
            </nav>
          )}
          <div className="reader-directory-body">
            <div className="w-bar wiki-toc-head">
              <Link className="reader-overview" to="/?section=toc">
                全部主题 <span>{pages.length}</span>
              </Link>
              <div className="w-row">
                <Link
                  className={`w-btn wiki-toc-dock-btn${isGraphView ? " is-active" : ""}`}
                  to={
                    canonicalId || graphFocusParam
                      ? `/wiki?view=graph&focus=${encodeURIComponent(canonicalId ?? graphFocusParam ?? "")}`
                      : "/wiki?view=graph"
                  }
                  data-testid="wiki-toc-view-switch"
                  title="打开知识导览星图"
                >
                  <Network size={12} aria-hidden="true" />
                  <span>导览星图</span>
                </Link>
                {hasDockableTargets && (
                  <button
                    type="button"
                    className="w-btn wiki-toc-dock-btn"
                    data-testid="wiki-toc-dock-toggle"
                    title={isDocked ? "收起分屏实验台 (⌘\\)" : "停靠实验台 (⌘\\)"}
                    onClick={() => dockStage?.toggleDock()}
                  >
                    <PanelRight size={12} aria-hidden="true" />
                    <span>{isDocked ? "收回" : "分屏"}</span>
                    <kbd className="w-tag is-mono is-border wiki-kbd-chip">⌘\</kbd>
                  </button>
                )}
              </div>
            </div>
            <nav ref={tocNav} className="wiki-toc" data-testid="wiki-toc" aria-label="知识库目录">
              <div className="wiki-toc-search">
                <label className="reader-search">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="search"
                    aria-label="搜索知识库目录"
                    placeholder="搜索概念、别名或参数"
                    value={directoryQuery}
                    onChange={(event) => setDirectoryQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        !event.nativeEvent.isComposing &&
                        directoryQuery.trim() &&
                        matchingIds !== null &&
                        matchingIds.size === 0
                      ) {
                        event.preventDefault();
                        requestOpenQuickSearch({
                          query: directoryQuery.trim(),
                          origin: event.currentTarget,
                        });
                      }
                    }}
                  />
                </label>
                {directoryQuery && (
                  <button type="button" onClick={() => setDirectoryQuery("")}>
                    清除搜索
                  </button>
                )}
                {query && matchingIds !== null && (
                  <div className="w-bar">
                    <small role="status">
                      {matchingIds.size ? `${matchingIds.size} 个匹配页面` : "没有匹配的页面"}
                    </small>
                    <button
                      type="button"
                      className="w-btn"
                      data-testid="wiki-toc-open-fullsearch"
                      onClick={(event) => {
                        requestOpenQuickSearch({
                          query: directoryQuery.trim(),
                          origin: event.currentTarget,
                        });
                      }}
                    >
                      搜全文 ↗
                    </button>
                  </div>
                )}
              </div>
              <WikiDirectoryTocList
                toc={toc}
                matchingIds={matchingIds}
                query={query}
                activeId={activeId}
                expandedGroups={expandedGroups}
                setGroupOpen={setGroupOpen}
                prefetchPage={prefetchPage}
                tocNav={tocNav}
                tocPinnedScrollRef={tocPinnedScrollRef}
              />
              <details className="reader-build-info">
                <summary>内容与版本</summary>
                <small data-testid="reader-version" title={revision}>
                  {`${mode === "build" ? "构建版本" : "知识版本"} ${revision.slice(0, 12)}`}
                </small>
                <p>结论的适用版本与来源列在各篇正文中。</p>
                {snapshotError && <small role="status">{snapshotError}</small>}
              </details>
            </nav>
          </div>
          <ReaderResizeHandle side="directory" />
        </aside>

        <main className="wiki-main" id="main-content" tabIndex={-1}>
          {isGraphView && (
            <Suspense
              fallback={
                <p className="reader-loading" role="status">
                  正在载入导览星图…
                </p>
              }
            >
              <LazyWikiCausalGraphView initialFocusParam={graphFocusParam} />
            </Suspense>
          )}
          {id && !isRetiredGuideRoute && !page && !knownPage && <MissingPage id={id} skipped={skipped} />}
          {id && (!page || pageError) && knownPage && (
            <p className="reader-loading" role="status">
              {pageError || "正在载入正文…"}
              {/* A failed module import is cached by the browser until the document reloads. */}
              {pageError && (
                <button type="button" onClick={() => window.location.reload()}>
                  重试
                </button>
              )}
            </p>
          )}
          {page && !pageError && (
            <>
              <Article
                key={page.fm.id}
                page={page.fm}
                body={page.body}
                compiled={page.compiled}
                diagrams={diagrams}
                activePartTitle={activePart?.title}
                activeSectionTitle={activeSection?.title}
                readingContext={readingContext}
                readingTitleOf={readingTitleOf}
                isTransitioning={isTransitioningPage}
                backendAvailable={backendAvailable}
                readerMode={mode}
                hideAskDock={panel !== "closed" || isDocked || isGraphView}
                onHeadingsChange={setArticleHeadings}
                onPrewarmEvidence={prewarmCurrentEvidence}
                onOpenSource={openSourceEvidence}
                onOpenDiagram={openDiagramEvidence}
                onOpenChat={openChat}
                onOpenPageEvidence={handleOpenPageEvidence}
                onAskSelection={handleAskSelection}
              />
              <nav className="reader-pagination" aria-label="章节翻页">
                {orderedPages[currentIndex - 1] ? (
                  <Link
                    to={`/wiki/${orderedPages[currentIndex - 1]!.id}`}
                    title={pageDisplayTitle(orderedPages[currentIndex - 1]!)}
                    style={{ minWidth: 0 }}
                    onMouseEnter={() => prefetchPage(orderedPages[currentIndex - 1]!.id)}
                    onFocus={() => prefetchPage(orderedPages[currentIndex - 1]!.id)}
                  >
                    <small>
                      <ArrowLeft size={14} /> 上一节
                    </small>
                    <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                      {pageDisplayTitle(orderedPages[currentIndex - 1]!)}
                    </span>
                  </Link>
                ) : (
                  <span />
                )}
                {orderedPages[currentIndex + 1] && (
                  <Link
                    to={`/wiki/${orderedPages[currentIndex + 1]!.id}`}
                    title={pageDisplayTitle(orderedPages[currentIndex + 1]!)}
                    style={{ minWidth: 0 }}
                    onMouseEnter={() => prefetchPage(orderedPages[currentIndex + 1]!.id)}
                    onFocus={() => prefetchPage(orderedPages[currentIndex + 1]!.id)}
                  >
                    <small>
                      下一节 <ArrowRight size={14} />
                    </small>
                    <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                      {pageDisplayTitle(orderedPages[currentIndex + 1]!)}
                    </span>
                  </Link>
                )}
              </nav>
            </>
          )}
        </main>
        {isDocked && dockStage && (
          <aside className="wiki-dock-stage" data-testid="wiki-dock-stage" aria-label="分屏交互实验台">
            <header className="wiki-dock-topbar">
              <div className="wiki-dock-tabs" role="tablist" aria-label="已停靠实验台切换">
                {dockStage.targets.map((target) => {
                  const active = target.id === dockStage.activeTargetId;
                  return (
                    <button
                      key={target.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`wiki-dock-tab${active ? " is-active" : ""}`}
                      onClick={() => dockStage.dockTarget(target.id)}
                    >
                      <span className="wiki-dock-tab-kind">
                        {target.kind === "specimen" ? "CALIPER" : target.kind === "scene" ? "3D" : "FIG"}
                      </span>
                      <span className="wiki-dock-tab-title">{target.title}</span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="wiki-dock-close-btn"
                data-testid="wiki-dock-close"
                title="退出分屏实验台 (⌘\)"
                onClick={() => dockStage.undock()}
              >
                <span>收起分屏</span>
                <kbd className="wiki-kbd-chip">⌘\</kbd>
                <X size={13} aria-hidden="true" />
              </button>
            </header>
            <div className="wiki-dock-stage-body" ref={dockStage.setStageHost} />
          </aside>
        )}
      </div>
    </div>
  );
}

/**
 * 路由指向的页不在快照里。被跳过的坏页（写手存了半页、校验没过）只说「暂不可用」，
 * 校验细节在 console 里给写手看，不堆给读者；快照里根本没有的页才说「还没有」。
 */
export function MissingPage({ id, skipped }: { id: string; skipped: ReadonlySet<string> }) {
  return skipped.has(id) ? (
    <div className="wiki-empty" data-testid="wiki-unavailable">
      <BookOpen size={28} />
      <strong>{id}</strong>
      <p>该页暂不可用</p>
    </div>
  ) : (
    <div className="wiki-empty" data-testid="wiki-notfound">
      <BookOpen size={28} />
      <strong>知识库里还没有「{id}」这一页</strong>
      <p>可以从左侧目录挑一页读，或让灌种流程补上这个词条。</p>
    </div>
  );
}

export interface MarginSourcePin {
  readonly index: number;
  readonly ref: string;
  readonly label: string;
  readonly note: string;
  readonly meta: string;
  readonly isCode: boolean;
}

const SOURCE_PATH_HINTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/worker_v1|npu_worker|\/worker\.py/i, "NPU Worker · 显存剖析与执行主环"],
  [/model_runner/i, "ModelRunner · 前向与 ACLGraph 回放"],
  [/kv_cache_manager|block_pool|block_table/i, "Paged KV 块表与物理块池管理"],
  [/ascend_config|compilation_config|\/config\.py/i, "昇腾配置体系与参数约束"],
  [/kv_connector|mooncake|llmdatadist|nixl/i, "PD 分离与跨实例 KV 传输连接器"],
  [/distributed|communicator|parallel_state|hccl/i, "HCCL 集合通信与并行拓扑域"],
  [/quantization|quant|w8a8|w4a8|fp8/i, "昇腾低比特量化与权重反量化"],
  [/spec_decode|mtp|eagle/i, "投机解码 / MTP 校验流水线"],
  [/attention|mla|flash_attn|paged_attn/i, "注意力算子与 MLA / GQA 后端"],
  [/compilation|acl_graph|torchair|piecewise/i, "ACLGraph / 图编译捕获优化"],
  [/fused_moe|\/ops\/|custom_ops/i, "昇腾自定义融合算子与 MoE 路由"],
  [/scheduler|preempt/i, "连续批调度与抢占排班逻辑"],
  [/engine\/|core\.py|async_llm/i, "EngineCore 请求调度主循环"],
  [/rfork|weight_loader|model_loader/i, "模型权重加载与零拷贝快载"],
  [/platform\.py|ascend_platform/i, "昇腾 NPU 平台适配与特性门控"],
  [/patch\//i, "vllm-ascend 补丁层与运行时接管"],
];

/** Describe an AST / raw / URL source pin with human-readable domain context & monospace range. */
export function describeSourcePin(ref: string): Omit<MarginSourcePin, "index" | "ref"> {
  const repo = parseRepoRef(ref);
  if (repo) {
    const file = repo.path.split("/").at(-1) ?? repo.path;
    const range =
      repo.lineStart !== undefined
        ? repo.lineEnd !== undefined && repo.lineEnd !== repo.lineStart
          ? `#L${repo.lineStart}-L${repo.lineEnd}`
          : `#L${repo.lineStart}`
        : "";
    const hint = SOURCE_PATH_HINTS.find(([re]) => re.test(repo.path))?.[1];
    const dir = repo.path.split("/").slice(-2, -1)[0];
    const note = hint ?? (dir ? `${dir} 模块实现与源码核验` : `${repo.repo} 固定提交源码`);
    return {
      label: `${file}${range}`,
      note,
      meta: `${repo.repo}@${repo.commit.slice(0, 7)}`,
      isCode: true,
    };
  }
  const raw = parseRawRef(ref);
  if (raw) {
    const hash = /sha256-([a-f0-9]{8})/.exec(raw.path)?.[1] ?? "snapshot";
    const range = raw.lineEnd > raw.lineStart ? `#L${raw.lineStart}-L${raw.lineEnd}` : `#L${raw.lineStart}`;
    return {
      label: `raw:${hash}${range}`,
      note: "已核验官方文档 / 实测基准原文快照",
      meta: "SHA-256 离线快照",
      isCode: false,
    };
  }
  try {
    const u = new URL(ref);
    const host = u.hostname.replace(/^www\./, "");
    const tail = u.pathname.split("/").filter(Boolean).slice(-2).join("/");
    const note =
      host === "github.com"
        ? "GitHub 上游 PR / Issue 变更记录"
        : host.includes("vllm")
          ? "vLLM 官方架构与参数文档"
          : host.includes("hiascend") || host.includes("huawei")
            ? "昇腾 CANN / MindStudio 官方手册"
            : host.includes("arxiv.org")
              ? "原始论文推导与方法出处"
              : "外部技术资料与原始参考";
    return {
      label: tail ? `${host}/${tail}` : host,
      note,
      meta: host,
      isCode: false,
    };
  } catch {
    return {
      label: ref.length > 36 ? `${ref.slice(0, 34)}…` : ref,
      note: "本页引用出处",
      meta: "参考来源",
      isCode: false,
    };
  }
}

function collectCompiledTextBlocks(node: CompiledNode | undefined, out: string[]): void {
  if (!node || out.length > 160) return;
  if (typeof node === "string") return;
  if (node.tagName === "p" || node.tagName === "li") {
    const chunks: string[] = [];
    const walk = (n: CompiledNode) => {
      if (typeof n === "string") {
        chunks.push(n);
        return;
      }
      if (n.type === "text" && typeof n.value === "string") {
        chunks.push(n.value);
        return;
      }
      if (Array.isArray(n.children)) {
        for (const c of n.children) walk(c as CompiledNode);
      }
    };
    walk(node);
    const line = chunks.join("").replace(/\s+/g, " ").trim();
    if (line.includes("[")) out.push(line);
    return;
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectCompiledTextBlocks(child as CompiledNode, out);
  }
}

interface ExtractedMarginNote {
  readonly slug: string;
  readonly num: string;
  readonly title: string;
  readonly detail: string;
  readonly refId: string;
}

function hastHasClass(node: CompiledNode, className: string): boolean {
  const cls = node.properties?.className;
  if (Array.isArray(cls)) return cls.includes(className);
  if (typeof cls === "string") return cls.split(/\s+/).includes(className);
  return false;
}

function hastAttrString(node: CompiledNode, camel: string, kebab: string): string {
  const props = node.properties;
  if (!props) return "";
  const val = props[camel] ?? props[kebab];
  return typeof val === "string" || typeof val === "number" ? String(val) : "";
}

function findAnnotationText(node: CompiledNode): string | null {
  if (node.type === "element" && node.tagName === "annotation") {
    const parts: string[] = [];
    const walkText = (cur: CompiledNode) => {
      if (cur.type === "text" && typeof cur.value === "string") parts.push(cur.value);
      if (Array.isArray(cur.children)) {
        for (const c of cur.children) walkText(c);
      }
    };
    walkText(node);
    return parts.join("");
  }
  if (Array.isArray(node.children)) {
    for (const c of node.children) {
      const hit = findAnnotationText(c);
      if (hit !== null) return hit;
    }
  }
  return null;
}

function extractHastSidenoteText(node: CompiledNode, out: string[]): void {
  if (node.type === "text" && typeof node.value === "string") {
    out.push(node.value);
    return;
  }
  if (node.type === "element" && hastHasClass(node, "katex")) {
    const tex = findAnnotationText(node);
    if (tex) {
      out.push(tex);
      return;
    }
  }
  if (Array.isArray(node.children)) {
    for (const c of node.children) extractHastSidenoteText(c, out);
  }
}

function findFirstStrongNode(node: CompiledNode): CompiledNode | null {
  if (node.type === "element" && node.tagName === "strong") return node;
  if (Array.isArray(node.children)) {
    for (const c of node.children) {
      const hit = findFirstStrongNode(c);
      if (hit) return hit;
    }
  }
  return null;
}

function findSidenoteBodyNode(node: CompiledNode): CompiledNode | null {
  if (node.type === "element" && hastHasClass(node, "wiki-sidenote-body")) return node;
  if (Array.isArray(node.children)) {
    for (const c of node.children) {
      const hit = findSidenoteBodyNode(c);
      if (hit) return hit;
    }
  }
  return null;
}

/** Extract static sidenote / formula margin notes directly from compiled HAST (0 DOM cloning in useLayoutEffect). */
export function extractMarginNotesFromHast(root: CompiledNode | undefined): ExtractedMarginNote[] {
  if (!root) return [];
  const refIdBySlug = new Map<string, string>();
  const sidenoteNodes: CompiledNode[] = [];

  const collect = (node: CompiledNode) => {
    if (node.type === "element") {
      if (hastHasClass(node, "wiki-sidenote-ref")) {
        const slug = hastAttrString(node, "dataSidenoteId", "data-sidenote-id");
        const id = hastAttrString(node, "id", "id");
        if (slug && id && !refIdBySlug.has(slug)) refIdBySlug.set(slug, id);
      }
      if (hastHasClass(node, "wiki-sidenote")) {
        sidenoteNodes.push(node);
        return;
      }
    }
    if (Array.isArray(node.children)) {
      for (const c of node.children) collect(c);
    }
  };
  collect(root);

  const extracted: ExtractedMarginNote[] = [];
  for (const noteNode of sidenoteNodes) {
    const slug = hastAttrString(noteNode, "dataSidenoteId", "data-sidenote-id");
    if (!slug) continue;
    const num =
      hastAttrString(noteNode, "dataSidenoteNum", "data-sidenote-num") || String(extracted.length + 1);
    const bodyNode = findSidenoteBodyNode(noteNode);
    if (!bodyNode) continue;
    const bodyParts: string[] = [];
    extractHastSidenoteText(bodyNode, bodyParts);
    const bodyText = bodyParts.join("").replace(/\s+/g, " ").trim();
    if (!bodyText) continue;
    const firstStrong = findFirstStrongNode(bodyNode);
    let strongText = "";
    if (firstStrong) {
      const strongParts: string[] = [];
      extractHastSidenoteText(firstStrong, strongParts);
      strongText = strongParts.join("").replace(/\s+/g, " ").trim();
    }
    let title = bodyText;
    let detail = bodyText;
    if (strongText && strongText.length <= 24 && bodyText.startsWith(strongText)) {
      const rest = bodyText
        .slice(strongText.length)
        .replace(/^[：:\s—–-]+/, "")
        .trim();
      if (rest) {
        title = strongText;
        detail = rest;
      }
    }
    const refId = refIdBySlug.get(slug) || `sidenote-${slug}`;
    extracted.push({ slug, num, title, detail, refId });
  }
  return extracted;
}

/** Extract concise Tufte margin commentary for cited sources (`[C1]`, `[S2]`, `[M3]`...) from prose. */
export function extractSourceCitationNotes(
  compiled: CompiledNode | undefined,
  body: string,
): Map<number, string> {
  const notes = new Map<number, string>();
  const blocks: string[] = [];
  if (compiled) {
    collectCompiledTextBlocks(compiled, blocks);
  } else if (body) {
    for (const line of body.split("\n")) {
      if (/\[[SCDAIM!]\d+\]/.test(line)) blocks.push(line);
    }
  }
  const citeRe = /\[[SCDAIM!](\d+)\]/g;
  for (const block of blocks) {
    const clean = block
      .replace(/^\s*[-*+]\s+/, "")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    let match = citeRe.exec(clean);
    while (match !== null) {
      const idx = Number(match[1]) - 1;
      if (idx >= 0 && !notes.has(idx)) {
        const before = clean
          .slice(0, match.index)
          .replace(/\[[SCDAIM!]\d+\]/g, "")
          .trim();
        const segment = before
          .split(/[。！？；;]/)
          .map((s) => s.trim())
          .filter(Boolean)
          .at(-1);
        if (segment && segment.length >= 6) {
          notes.set(idx, segment.length > 44 ? `${segment.slice(0, 42)}…` : segment);
        }
      }
      match = citeRe.exec(clean);
    }
    citeRe.lastIndex = 0;
  }
  return notes;
}

export const Article = memo(function Article({
  page,
  body,
  compiled,
  diagrams,
  activePartTitle,
  activeSectionTitle,
  readingContext,
  readingTitleOf,
  isTransitioning = false,
  backendAvailable = "unknown",
  readerMode = "build",
  hideAskDock = false,
  onHeadingsChange,
  onPrewarmEvidence,
  onOpenSource,
  onOpenDiagram,
  onOpenChat,
  onOpenPageEvidence,
  onAskSelection,
}: {
  page: RegistryEntry;
  body: string;
  compiled?: CompiledNode | undefined;
  /** 图跟着同一份知识快照传下来，不另起一次订阅 */
  diagrams: Map<string, string>;
  activePartTitle?: string | undefined;
  activeSectionTitle?: string | undefined;
  /** 顺读主干上下文；非主干页面为 undefined，不渲染任何顺读路标 */
  readingContext?: ReadingStopContext | undefined;
  readingTitleOf?: ReadingTitleOf | undefined;
  isTransitioning?: boolean | undefined;
  backendAvailable?: ReturnType<typeof useWikiAssistant>["backendAvailable"] | undefined;
  readerMode?: "build" | "local" | undefined;
  hideAskDock?: boolean | undefined;
  onHeadingsChange?: ((headings: PageHeading[]) => void) | undefined;
  onPrewarmEvidence?: (() => void) | undefined;
  onOpenSource?: ((sourceIndex: number, trigger: HTMLElement | null) => void) | undefined;
  onOpenDiagram?: ((diagramId: string, trigger: HTMLElement | null) => void) | undefined;
  onOpenChat?: ReturnType<typeof useWikiAssistant>["openChat"] | undefined;
  onOpenPageEvidence?: ((trigger?: HTMLElement | null) => void) | undefined;
  onAskSelection?:
    | ((payload: {
        quote: string;
        sectionTitle: string;
        citationTitle: string;
        sourceIndex: number;
        attachment: PendingChatAttachment;
        trigger: HTMLElement | null;
      }) => void)
    | undefined;
}) {
  // hash 路由下 `#/wiki/<id>#锚点` 的锚点在 location.hash。跨页链接、页内链接、直接打开
  // 带锚点的地址都走这里；换页时新正文和标题 id 已在同一次提交里渲染好。
  const { hash, state: locationState } = useLocation();
  const quickSearchState =
    locationState && typeof locationState === "object"
      ? (locationState as { readonly quickSearchQuery?: unknown; readonly quickSearchNonce?: unknown })
      : null;
  const quickSearchQuery =
    typeof quickSearchState?.quickSearchQuery === "string" ? quickSearchState.quickSearchQuery : "";
  const quickSearchNonce =
    typeof quickSearchState?.quickSearchNonce === "number" ? quickSearchState.quickSearchNonce : 0;
  const handledQuickSearchKeyRef = useRef<string>("");
  const hasContent = Boolean(body || compiled);
  const [selectionToolbarActive, setSelectionToolbarActive] = useState(false);
  const [fallbackCommitSeq, setFallbackCommitSeq] = useState(0);
  const handleFallbackRendered = useCallback(() => {
    setFallbackCommitSeq((n) => n + 1);
  }, []);
  const colophonRef = useRef<HTMLDivElement>(null);
  const [openPopover, setOpenPopover] = useState<"prereqs" | "aliases" | "toc" | null>(null);
  useEffect(() => {
    if (!openPopover) return;
    const onPointerDown = (event: PointerEvent) => {
      if (colophonRef.current && !colophonRef.current.contains(event.target as Node)) {
        setOpenPopover(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenPopover(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openPopover]);
  // 本页目录的条目从渲染好的正文里读（id 由 anchors.ts 生成），在绘制前拿到，不闪一下
  const bodyRef = useRef<HTMLDivElement>(null);
  const readingRef = useRef<HTMLDivElement>(null);
  const codeNodesRef = useRef<Array<{ el: HTMLElement; text: string }>>([]);
  const activeProbeHitsRef = useRef<Set<HTMLElement>>(new Set());
  const [headings, setHeadings] = useState<PageHeading[]>([]);
  const compiledMarginNotes = useMemo(
    () => (compiled ? extractMarginNotesFromHast(compiled) : null),
    [compiled],
  );
  const [fallbackMarginNotes, setFallbackMarginNotes] = useState<readonly ExtractedMarginNote[]>([]);
  const marginNotes = compiledMarginNotes ?? fallbackMarginNotes;
  const [openMarginNoteSlug, setOpenMarginNoteSlug] = useState<string | null>(() =>
    compiledMarginNotes && compiledMarginNotes.length > 0 && compiledMarginNotes.length <= 4
      ? compiledMarginNotes[0]!.slug
      : null,
  );
  useEffect(() => {
    if (!compiledMarginNotes) return;
    setOpenMarginNoteSlug(
      compiledMarginNotes.length > 0 && compiledMarginNotes.length <= 4 ? compiledMarginNotes[0]!.slug : null,
    );
  }, [compiledMarginNotes]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: fallbackCommitSeq 与 diagrams.size 确保异步 Markdown/图表/3D 撑开后重新对齐锚点
  useEffect(() => {
    if (!hash || !page.id || !hasContent || isTransitioning) return;
    let live = true;
    let userInterrupted = false;
    let highlighted = false;
    let pendingRaf = 0;
    const el = bodyRef.current;
    let sceneObserver: MutationObserver | undefined;

    const align = () => {
      if (!live || userInterrupted) return;
      const hit = scrollToWikiFragment(hash, { highlight: !highlighted });
      if (hit) highlighted = true;
      if (hit || !el?.querySelector(".reader-loading")) sceneObserver?.disconnect();
    };

    const scheduleAlign = () => {
      if (!live || userInterrupted || pendingRaf) return;
      pendingRaf = requestAnimationFrame(() => {
        pendingRaf = 0;
        align();
      });
    };

    const interrupt = () => {
      userInterrupted = true;
      sceneObserver?.disconnect();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "PageUp" ||
        event.key === "PageDown" ||
        event.key === "Home" ||
        event.key === "End" ||
        event.key === " "
      ) {
        interrupt();
      }
    };

    // 慢网下 WikiScene 可能在布局稳定后才替换加载提示。此时锚点还不存在，
    // 屏外场景也不会请求 GLB，需等目标挂载后再对齐一次。
    if (
      hash.startsWith("#scene-") &&
      el?.querySelector(".reader-loading") &&
      typeof MutationObserver !== "undefined"
    ) {
      sceneObserver = new MutationObserver(scheduleAlign);
      sceneObserver.observe(el, { childList: true, subtree: true });
    }
    scheduleAlign();
    // 直接打开或跨页跳转时，字体、异步 SVG/WebP 图、CalcBlock 与 3D 场景会在 50-400ms 内把正文撑开：
    // 1500ms 窗口内跟踪 bodyRef 高度变化与媒体 load 自动复对齐，一旦用户手动滚屏即刻停手。
    void document.fonts?.ready.then(scheduleAlign);
    let lastHeight = el?.scrollHeight ?? 0;
    const resizeObserver =
      el && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            const nextHeight = el.scrollHeight;
            if (Math.abs(nextHeight - lastHeight) >= 2) {
              lastHeight = nextHeight;
              scheduleAlign();
            }
          })
        : null;
    if (el && resizeObserver) resizeObserver.observe(el);
    el?.addEventListener("load", scheduleAlign, true);
    window.addEventListener("wheel", interrupt, { passive: true });
    window.addEventListener("keydown", onKeyDown);

    const settleTimer = setTimeout(() => {
      resizeObserver?.disconnect();
      el?.removeEventListener("load", scheduleAlign, true);
    }, 1500);

    return () => {
      live = false;
      clearTimeout(settleTimer);
      if (pendingRaf) cancelAnimationFrame(pendingRaf);
      sceneObserver?.disconnect();
      resizeObserver?.disconnect();
      el?.removeEventListener("load", scheduleAlign, true);
      window.removeEventListener("wheel", interrupt);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [hash, page.id, hasContent, isTransitioning, fallbackCommitSeq, diagrams.size]);
  // 从 Ctrl+K 搜到仅位于「## 对照源码」折叠区内的符号或条文时，自动展开折叠区并滚到首个命中项
  // biome-ignore lint/correctness/useExhaustiveDependencies: fallbackCommitSeq 确保异步 Markdown 渲染后重新检测并展开对照源码
  useEffect(() => {
    if (hash || !quickSearchQuery || !page.id || !hasContent || isTransitioning) return;
    const key = `${page.id}|${quickSearchQuery}|${quickSearchNonce}`;
    if (handledQuickSearchKeyRef.current === key) return;
    const el = bodyRef.current;
    if (!el) return;
    const hitEl = expandSourceSectionForSearchQuery(el, quickSearchQuery, {
      title: page.title,
      summary: page.summary,
    });
    if (!hitEl) return;
    handledQuickSearchKeyRef.current = key;
    expandAncestorDetails(hitEl);
    onPrewarmEvidence?.();
    let scrolled = false;
    const raf = requestAnimationFrame(() => {
      scrolled = true;
      hitEl.scrollIntoView?.({ block: "center" });
      hitEl.classList.add("is-anchor-target");
    });
    const timer = setTimeout(() => {
      hitEl.classList.remove("is-anchor-target");
    }, 1800);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      if (!scrolled && handledQuickSearchKeyRef.current === key) {
        handledQuickSearchKeyRef.current = "";
      }
      hitEl.classList.remove("is-anchor-target");
    };
  }, [
    hash,
    quickSearchQuery,
    quickSearchNonce,
    page.id,
    page.title,
    page.summary,
    hasContent,
    isTransitioning,
    fallbackCommitSeq,
    onPrewarmEvidence,
  ]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: body、compiled 与 fallbackCommitSeq 变化均代表正文 DOM 更新，需重读标题锚点
  useLayoutEffect(() => {
    const el = bodyRef.current;
    const next = el && hasContent ? readHeadings(el) : [];
    setHeadings(next);
    onHeadingsChange?.(next);
    if (!el || !hasContent) {
      codeNodesRef.current = [];
      activeProbeHitsRef.current.clear();
      if (!compiled) {
        setFallbackMarginNotes([]);
        setOpenMarginNoteSlug(null);
      }
      return;
    }
    codeNodesRef.current = Array.from(el.querySelectorAll<HTMLElement>(":not(pre) > code"), (node) => ({
      el: node,
      text: node.textContent ?? "",
    }));
    activeProbeHitsRef.current.clear();
    if (compiled) {
      return;
    }
    const extractedNotes: ExtractedMarginNote[] = [];
    for (const noteEl of el.querySelectorAll<HTMLElement>(".wiki-sidenote")) {
      const slug = noteEl.dataset.sidenoteId ?? "";
      if (!slug) continue;
      const num = noteEl.dataset.sidenoteNum ?? String(extractedNotes.length + 1);
      const body = noteEl.querySelector(".wiki-sidenote-body");
      if (!body) continue;
      const bodyContainer = body.cloneNode(true) as HTMLElement;
      // KaTeX provides MathML, TeX and visual spans for the same expression.
      for (const formula of bodyContainer.querySelectorAll(".katex")) {
        const tex = formula.querySelector("annotation")?.textContent;
        if (tex) formula.replaceWith(tex);
      }
      const bodyText = bodyContainer.textContent?.replace(/\s+/g, " ").trim() ?? "";
      if (!bodyText) continue;
      const firstStrong = bodyContainer.querySelector("strong");
      const strongText = firstStrong?.textContent?.replace(/\s+/g, " ").trim() ?? "";
      let title = bodyText;
      let detail = bodyText;
      if (strongText && strongText.length <= 24 && bodyText.startsWith(strongText)) {
        const rest = bodyText
          .slice(strongText.length)
          .replace(/^[：:\s—–-]+/, "")
          .trim();
        if (rest) {
          title = strongText;
          detail = rest;
        }
      }
      const refBtn = el.querySelector<HTMLElement>(
        `.wiki-sidenote-ref[data-sidenote-id="${CSS.escape(slug)}"]`,
      );
      const refId = refBtn?.id || `sidenote-${slug}`;
      extractedNotes.push({ slug, num, title, detail, refId });
    }
    setFallbackMarginNotes(extractedNotes);
    setOpenMarginNoteSlug(
      extractedNotes.length > 0 && extractedNotes.length <= 4 ? extractedNotes[0]!.slug : null,
    );
  }, [body, compiled, hasContent, fallbackCommitSeq, onHeadingsChange]);
  // 页内查找命中默认收起的「对照源码」等折叠区内部节点时，响应 beforematch 自动展开；
  // 展开「对照源码」或「查看来源」折叠区时提前预热本页离线证据包，点按 [C1] 等角标零等待秒开。
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onBeforeMatch = (event: Event) => {
      if (event.target instanceof Element) expandAncestorDetails(event.target);
    };
    const onToggle = (event: Event) => {
      if (
        event.target instanceof HTMLDetailsElement &&
        event.target.open &&
        (event.target.classList.contains("wiki-source-check") ||
          event.target.classList.contains("wiki-sources"))
      ) {
        onPrewarmEvidence?.();
      }
    };
    el.addEventListener("beforematch", onBeforeMatch);
    el.addEventListener("toggle", onToggle, true);
    let probeTimer: ReturnType<typeof setTimeout> | null = null;
    const onPointerOver = (event: MouseEvent) => {
      const code = (event.target as Element | null)?.closest?.(":not(pre) > code");
      if (!code || !el.contains(code)) return;
      const text = code.textContent?.trim() ?? "";
      if (text.length < 2 || text.length > 64) return;
      if (probeTimer !== null) clearTimeout(probeTimer);
      probeTimer = setTimeout(() => {
        probeTimer = null;
        publishHighlight({ source: "prose", symbol: text });
      }, 140);
    };
    const onPointerOut = (event: MouseEvent) => {
      const code = (event.target as Element | null)?.closest?.(":not(pre) > code");
      if (!code || !el.contains(code)) return;
      if (probeTimer !== null) {
        clearTimeout(probeTimer);
        probeTimer = null;
      }
      clearHighlight("prose");
    };
    const setSidenoteHover = (slug: string | null) => {
      const scope = readingRef.current ?? el;
      for (const node of scope.querySelectorAll<HTMLElement>("[data-sidenote-id][data-hover]")) {
        delete node.dataset.hover;
      }
      if (!slug) return;
      for (const node of scope.querySelectorAll<HTMLElement>(`[data-sidenote-id="${CSS.escape(slug)}"]`)) {
        node.dataset.hover = "true";
      }
    };
    const onSidenoteHoverIn = (event: MouseEvent) => {
      const hit = (event.target as Element | null)?.closest?.<HTMLElement>("[data-sidenote-id]");
      if (hit && el.contains(hit) && hit.dataset.sidenoteId) {
        setSidenoteHover(hit.dataset.sidenoteId);
        if (hit.classList.contains("wiki-sidenote-ref")) {
          setOpenMarginNoteSlug(hit.dataset.sidenoteId);
        }
      }
    };
    const onSidenoteHoverOut = (event: MouseEvent) => {
      const hit = (event.target as Element | null)?.closest?.<HTMLElement>("[data-sidenote-id]");
      if (!hit || !el.contains(hit)) return;
      const related = (event.relatedTarget as Element | null)?.closest?.<HTMLElement>("[data-sidenote-id]");
      if (related && related.dataset.sidenoteId === hit.dataset.sidenoteId) return;
      setSidenoteHover(null);
    };
    const onSidenoteClick = (event: MouseEvent) => {
      const targetEl = event.target as Element | null;
      const inlineNum = targetEl?.closest?.<HTMLElement>(".wiki-sidenote > .wiki-sidenote-num");
      if (inlineNum && el.contains(inlineNum)) {
        const slug = inlineNum.parentElement?.dataset.sidenoteId;
        if (slug) {
          const refBtn = el.querySelector<HTMLElement>(
            `.wiki-sidenote-ref[data-sidenote-id="${CSS.escape(slug)}"]`,
          );
          if (refBtn?.id) scrollToWikiFragment(`#${refBtn.id}`);
        }
        return;
      }
      const btn = targetEl?.closest?.<HTMLButtonElement>("button.wiki-sidenote-ref");
      if (!btn || !el.contains(btn)) return;
      const slug = btn.dataset.sidenoteId;
      if (!slug) return;
      const note = el.querySelector<HTMLElement>(`.wiki-sidenote[data-sidenote-id="${CSS.escape(slug)}"]`);
      if (!note) return;
      // Without a visible margin rail the note may sit below a long paragraph or table.
      if (!readingRef.current?.querySelector(".wiki-margin-notes")?.getClientRects().length) {
        note.scrollIntoView({ block: "center" });
        return;
      }
      const nextOpen = note.dataset.open !== "true";
      if (nextOpen) note.dataset.open = "true";
      else delete note.dataset.open;
      btn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
      setOpenMarginNoteSlug(nextOpen ? slug : (prev) => (prev === slug ? null : prev));
    };
    el.addEventListener("mouseover", onPointerOver);
    el.addEventListener("mouseout", onPointerOut);
    el.addEventListener("mouseover", onSidenoteHoverIn);
    el.addEventListener("mouseout", onSidenoteHoverOut);
    el.addEventListener("click", onSidenoteClick);

    const unsubscribeProbe = subscribeHighlight((probe) => {
      const symbol = probe?.symbol;
      const activeHits = activeProbeHitsRef.current;
      for (const prev of activeHits) {
        delete prev.dataset.probeHit;
      }
      activeHits.clear();
      if (!symbol) return;
      let cached = codeNodesRef.current;
      if (cached.length === 0) {
        cached = Array.from(el.querySelectorAll<HTMLElement>(":not(pre) > code"), (node) => ({
          el: node,
          text: node.textContent ?? "",
        }));
        codeNodesRef.current = cached;
      }
      for (let i = 0; i < cached.length; i += 1) {
        const entry = cached[i]!;
        if (matchProbeSymbol(entry.text, symbol)) {
          entry.el.dataset.probeHit = "true";
          activeHits.add(entry.el);
        }
      }
    });

    return () => {
      if (probeTimer !== null) clearTimeout(probeTimer);
      el.removeEventListener("beforematch", onBeforeMatch);
      el.removeEventListener("toggle", onToggle, true);
      el.removeEventListener("mouseover", onPointerOver);
      el.removeEventListener("mouseout", onPointerOut);
      el.removeEventListener("mouseover", onSidenoteHoverIn);
      el.removeEventListener("mouseout", onSidenoteHoverOut);
      el.removeEventListener("click", onSidenoteClick);
      unsubscribeProbe();
    };
  }, [onPrewarmEvidence]);
  // 整页的算式块标签栏对齐（CalcBlock.tsx）：换页、正文变宽变窄、字体就绪后各量一次
  // biome-ignore lint/correctness/useExhaustiveDependencies: body、compiled 与 fallbackCommitSeq 变化均代表正文 DOM 更新，需重对算式标签宽度
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || !hasContent || !el.querySelector(".wiki-calc-label")) return;
    let width = -1;
    const align = () => {
      width = el.clientWidth;
      alignCalcLabels(el);
    };
    align();
    // 只跟宽度走：对齐本身会改变正文高度，按高度触发会自己追自己；
    // 拖拽调宽期间防抖，避免每像素触发整页算式标签强制回流导致卡顿
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      if (resizeTimer !== undefined) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resizeTimer = undefined;
        if (live && el.clientWidth !== width) align();
      }, 120);
    });
    observer.observe(el);
    let live = true;
    if (document.fonts?.status === "loading") void document.fonts.ready.then(() => live && align());
    return () => {
      live = false;
      if (resizeTimer !== undefined) clearTimeout(resizeTimer);
      observer.disconnect();
    };
  }, [body, compiled, hasContent, fallbackCommitSeq]);
  const articlePage = useMemo(
    () => ({ id: page.id, legacyAnchors: page.legacyAnchors, sources: page.sources }),
    [page.id, page.legacyAnchors, page.sources],
  );
  const specimenVariant = resolveLabSpecimenVariant(page.id);
  const specimenSlot = useMemo(
    () =>
      specimenVariant ? (
        <Suspense fallback={null}>
          <LazyLabSpecimen variant={specimenVariant} />
        </Suspense>
      ) : null,
    [specimenVariant],
  );
  // TOC state and hash navigation must not parse or remount the article again.
  const markdown = useMemo(() => {
    if (compiled) {
      return (
        <CompiledHastView
          root={compiled}
          page={articlePage}
          onOpenSource={onOpenSource}
          afterOpeningSlot={specimenSlot}
        />
      );
    }
    if (!body) return null;
    if (resolvedFallbackMarkdown) {
      const Resolved = resolvedFallbackMarkdown;
      return (
        <>
          <Resolved
            body={body}
            page={articlePage}
            onOpenSource={onOpenSource}
            onRendered={handleFallbackRendered}
          />
          {specimenSlot}
        </>
      );
    }
    return (
      <Suspense fallback={null}>
        <LazyFallbackMarkdown
          body={body}
          page={articlePage}
          onOpenSource={onOpenSource}
          onRendered={handleFallbackRendered}
        />
        {specimenSlot}
      </Suspense>
    );
  }, [articlePage, body, compiled, handleFallbackRendered, onOpenSource, specimenSlot]);
  // 只给长页（H2 ≥ 4）；短页一屏半就读完，导航只是噪音
  const withToc = hasPageToc(headings);
  const h2Count = useMemo(() => headings.filter((h) => h.level === 2).length, [headings]);
  const tocProps = { pageId: page.id, headings, scrollTo: scrollToWikiFragment };
  const prereqItems = useMemo(
    () => prerequisiteRelations(page.relations).filter((item) => Boolean(findByAlias(item.id))),
    [page.relations],
  );
  const marginSources = useMemo(() => {
    const citedNotes = extractSourceCitationNotes(compiled, body);
    const pins: MarginSourcePin[] = [];
    for (let i = 0; i < page.sources.length; i++) {
      const ref = page.sources[i]!;
      const info = describeSourcePin(ref);
      pins.push({
        index: i,
        ref,
        label: info.label,
        note: citedNotes.get(i) ?? info.note,
        meta: info.meta,
        isCode: info.isCode,
      });
    }
    // Prefer code AST pins first in the right margin, keeping original source index intact.
    const sorted = [...pins].sort((a, b) => Number(b.isCode) - Number(a.isCode) || a.index - b.index);
    return sorted.slice(0, 5);
  }, [page.sources, compiled, body]);
  // Show the 240px right margin rail (outline + clickable AST source pins) only on multi-section monograph pages
  // so short reference pages (like /wiki/embedding) retain full uncramped width without a blank ghost column.
  const hasMarginRail = withToc || marginNotes.length > 0;
  const [knobCatalogReady, setKnobCatalogReady] = useState(() => Boolean(resolvedKnobModule));
  useEffect(() => {
    if (page.type !== "param" || resolvedKnobModule) return;
    let active = true;
    void loadKnobCatalogModule()
      .then(() => {
        if (active) setKnobCatalogReady(true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [page.type]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: knobCatalogReady recomputes once the lazy param catalog loads
  const knobTarget = useMemo(
    () =>
      resolvePageKnobRadarTarget({
        id: page.id,
        type: page.type,
        title: page.title,
        aliases: page.aliases,
        verified: page.verified,
        summary: page.summary,
      }),
    [page.id, page.type, page.title, page.aliases, page.verified, page.summary, knobCatalogReady],
  );
  const workshopAnchor = headingSlug(fragmentId(hash));
  const articleErrataHref = useMemo(() => {
    const anchor = fragmentId(hash)?.trim() || "";
    const firstRepoSource = page.sources.find((s) => parseRepoRef(s) !== null);
    const parsedRepo = firstRepoSource ? parseRepoRef(firstRepoSource) : null;
    const pinnedUrl = firstRepoSource ? hrefOfSource(firstRepoSource) : undefined;
    const pageUrl = anchor ? `/#/wiki/${page.id}#${anchor}` : `/#/wiki/${page.id}`;
    const repoCommit = parsedRepo ? `${parsedRepo.repo}@${parsedRepo.commit}` : "";
    const versionRefs = versionOrder(page.verified).map(versionLabel);
    const versionEnvParts = [
      ...(versionRefs.length > 0 ? [versionRefs.join(", ")] : []),
      ...(repoCommit ? [repoCommit] : []),
    ];
    const lines = [
      `- 页面 ID: \`${page.id}\``,
      ...(anchor ? [`- 章节锚点: \`#${anchor}\``] : []),
      ...(repoCommit ? [`- 基线提交 SHA: \`${repoCommit}\``] : []),
      ...(pinnedUrl ? [`- 固定源码链接: ${pinnedUrl}`] : []),
      ...(firstRepoSource ? [`- 证据引用: \`${firstRepoSource}\``] : []),
      "",
      "### 勘误说明",
      "（请补充源码变更、行号偏移或结论差异）",
    ];
    const params = new URLSearchParams({
      template: "bug_or_errata.yml",
      area: "知识库正文 / 图示勘误（wiki）",
      title: `[勘误] ${page.id}${anchor ? `#${anchor}` : ""}`,
      page_url: pageUrl,
      description: lines.join("\n"),
    });
    if (versionEnvParts.length > 0) {
      params.set("version_env", versionEnvParts.join(" · "));
    }
    return `https://github.com/BailanCaptain/infra-lab/issues/new?${params.toString()}`;
  }, [page.id, page.sources, page.verified, hash]);
  const article = (
    <article className="wiki-article">
      <header className="wiki-article-head">
        {/* Single 32px Swiss Hairline Colophon — keeps Paragraph 1 above y <= 250–270px */}
        <div className="w-bar wiki-colophon-bar" ref={colophonRef}>
          <nav className="reader-breadcrumb" aria-label="当前位置">
            <Link
              className="reader-breadcrumb-overview"
              to="/?section=toc"
              data-testid="wiki-back-to-overview"
            >
              全书目录
            </Link>
            {activePartTitle && (
              <>
                <span className="wiki-colophon-slash" aria-hidden="true">
                  /
                </span>
                <span className="w-trunc wiki-colophon-crumb">{activePartTitle}</span>
              </>
            )}
            {activeSectionTitle && (
              <>
                <span className="wiki-colophon-slash" aria-hidden="true">
                  /
                </span>
                <span className="w-trunc wiki-colophon-crumb is-section">{activeSectionTitle}</span>
              </>
            )}
          </nav>

          <div className="wiki-article-meta">
            <div className="wiki-article-meta-facts">
              <span className="w-tag is-border wiki-type">{TYPE_LABEL[page.type] ?? page.type}</span>
              <EvidenceBadge level={page.evidence} variant="full" />
              {page.verified.length > 0 && (
                <>
                  <span className="wiki-article-meta-sep" aria-hidden="true">
                    ·
                  </span>
                  <span
                    className="wiki-versions"
                    data-testid="wiki-versions"
                    title={`更新于 ${page.updated} · 已对着这些版本的源码核对`}
                  >
                    {versionOrder(page.verified).map(versionLabel).join(" · ")}
                  </span>
                </>
              )}
              {page.type === "source" && (
                <>
                  <span className="wiki-article-meta-sep" aria-hidden="true">
                    ·
                  </span>
                  <span
                    className={`wiki-origin is-${page.origin}`}
                    data-testid="wiki-origin"
                    title="生产入口，与事实证据等级分开记录"
                  >
                    {
                      {
                        seed: "源码提取",
                        drop: "资料投喂",
                        chat: "问答沉淀",
                        pr: "PR 整理",
                        gap: "缺口补充",
                        direct: "直接撰写",
                      }[page.origin]
                    }
                  </span>
                </>
              )}
            </div>

            <div className="wiki-article-meta-actions">
              {prereqItems.length > 0 && (
                <button
                  type="button"
                  className="wiki-colophon-pop-btn"
                  data-testid="colophon-prereqs-btn"
                  aria-expanded={openPopover === "prereqs"}
                  onClick={() => setOpenPopover((cur) => (cur === "prereqs" ? null : "prereqs"))}
                >
                  先读 ({prereqItems.length}) ▾
                </button>
              )}
              {page.aliases.length > 0 && (
                <button
                  type="button"
                  className="wiki-colophon-pop-btn"
                  data-testid="colophon-aliases-btn"
                  aria-expanded={openPopover === "aliases"}
                  onClick={() => setOpenPopover((cur) => (cur === "aliases" ? null : "aliases"))}
                >
                  参数/别名 ({page.aliases.length}) ▾
                </button>
              )}
              {withToc && (
                <button
                  type="button"
                  className="wiki-colophon-pop-btn is-narrow-toc-btn"
                  data-testid="colophon-toc-btn"
                  aria-expanded={openPopover === "toc"}
                  onClick={() => setOpenPopover((cur) => (cur === "toc" ? null : "toc"))}
                >
                  大纲 ({h2Count}) ▾
                </button>
              )}
              <Link
                className="wiki-colophon-link"
                data-testid="article-open-graph"
                to={`/wiki?view=graph&focus=${encodeURIComponent(page.id)}`}
                title="在导览星图中查看前后因果"
              >
                <Network size={11} aria-hidden="true" />
                <span>导览星图</span>
              </Link>
              <Link
                className="wiki-colophon-link"
                data-testid="article-open-journey"
                {...workshopLink({
                  version: 1,
                  pageId: page.id,
                  targetVersion: wikiTargetVersion(page.id, page.verified),
                  ...(workshopAnchor && workshopAnchor.length <= 256 ? { anchor: workshopAnchor } : {}),
                })}
                title="前往溪谷工坊中的对应位置"
              >
                工坊定位
              </Link>
              <a
                className="wiki-colophon-link"
                data-testid="article-report-errata"
                href={articleErrataHref}
                target="_blank"
                rel="noopener noreferrer"
                title="发现源码变更、行号漂移或结论偏差？一键预填 GitHub 勘误模板"
              >
                源码过期 / 提勘误 ↗
              </a>
              {knobTarget ? (
                <Link
                  className="wiki-colophon-link is-knob-link"
                  data-testid="article-open-workbench"
                  to={knobTarget.to}
                  title={`前往推理工作台定位并核验 ${knobTarget.knobName} 的启动参数组合与版本边界`}
                >
                  去推理工作台验证 →
                </Link>
              ) : page.type === "param" ? (
                <Link
                  className="wiki-colophon-link is-knob-link"
                  data-testid="article-open-workbench"
                  to={`/tools?fromPage=${encodeURIComponent(page.id)}&ver=${isMainOnlyParamPage(page) ? "main" : "v0.34.0"}`}
                  title="前往推理工作台核验启动命令与硬件边界（该参数暂无专用旋钮）"
                >
                  前往推理工作台 →
                </Link>
              ) : null}
            </div>
          </div>

          {openPopover === "prereqs" && prereqItems.length > 0 && (
            <section className="w-card wiki-colophon-popover" aria-label="先读基础前置概念">
              <div className="w-bar wiki-colophon-pop-head">
                <span>PREREQUISITE GRAPH ({prereqItems.length})</span>
                <button
                  type="button"
                  className="wiki-colophon-pop-close"
                  aria-label="关闭先读浮层"
                  onClick={() => setOpenPopover(null)}
                >
                  ✕
                </button>
              </div>
              <PrerequisiteBar page={page} />
            </section>
          )}

          {openPopover === "aliases" && page.aliases.length > 0 && (
            <section className="w-card wiki-colophon-popover" aria-label="别名与参数名索引">
              <div className="w-bar wiki-colophon-pop-head">
                <span>ALIASES &amp; INDEXED KNOBS ({page.aliases.length})</span>
                <button
                  type="button"
                  className="wiki-colophon-pop-close"
                  aria-label="关闭别名浮层"
                  onClick={() => setOpenPopover(null)}
                >
                  ✕
                </button>
              </div>
              <div className="w-row">
                {page.aliases.map((alias) => (
                  <code key={alias} className="w-tag is-mono is-border">
                    {alias}
                  </code>
                ))}
              </div>
            </section>
          )}

          {openPopover === "toc" && withToc && (
            <section className="w-card wiki-colophon-popover is-toc-popover" aria-label="本页章节大纲">
              <div className="w-bar wiki-colophon-pop-head">
                <span>SECTION OUTLINE ({h2Count})</span>
                <button
                  type="button"
                  className="wiki-colophon-pop-close"
                  aria-label="关闭大纲浮层"
                  onClick={() => setOpenPopover(null)}
                >
                  ✕
                </button>
              </div>
              <ol className="wiki-pagetoc-list">
                {headings.map((h) => (
                  <li key={h.id} className={`is-h${h.level}`}>
                    <Link
                      to={{ pathname: `/wiki/${page.id}`, search: location.search, hash: `#${h.id}` }}
                      className="wiki-pagetoc-link"
                      onClick={() => {
                        if (fragmentId(location.hash) === h.id) scrollToWikiFragment(`#${h.id}`);
                        setOpenPopover(null);
                      }}
                    >
                      {h.text}
                    </Link>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>

        {readingContext && <ReadingPathRibbon context={readingContext} titleOf={readingTitleOf} />}
        <h1 className="display wiki-article-title" style={{ overflowWrap: "anywhere" }}>
          {pageDisplayTitle(page)}
        </h1>
        <p className="wiki-summary">{page.summary}</p>
      </header>

      <div className="wiki-body" data-testid="wiki-body" ref={bodyRef}>
        <DiagramPageContext.Provider value={page.id}>
          <DiagramEvidenceContext.Provider value={onOpenDiagram}>
            <DiagramSnapshot.Provider value={diagrams}>{markdown}</DiagramSnapshot.Provider>
          </DiagramEvidenceContext.Provider>
        </DiagramPageContext.Provider>
        {readingContext && (
          <ReadingPathExitSignpost context={readingContext} bodyRef={bodyRef} titleOf={readingTitleOf} />
        )}

        <WhatsNext page={page} />
        <details
          className="wiki-sources"
          data-testid="wiki-sources"
          onMouseEnter={() => onPrewarmEvidence?.()}
        >
          <summary>查看来源（{page.sources.length}）</summary>
          <p>来源供你核对原文；有来源不代表本页结论已经验证。</p>
          <ol>
            {(() => {
              const seen = new Map<string, number>();
              return page.sources.map((source, i) => {
                const occ = (seen.get(source) ?? 0) + 1;
                seen.set(source, occ);
                const itemKey = occ > 1 ? `${source}##${occ}` : source;
                const href = hrefOfSource(source);
                return (
                  <li key={itemKey} className="wiki-source-item">
                    <span className="wiki-source-row">
                      <button
                        type="button"
                        className="wiki-source-open"
                        data-testid={`source-item-open-${i + 1}`}
                        onClick={(event) => onOpenSource?.(i, event.currentTarget)}
                      >
                        {source}
                      </button>
                      {href && (
                        <a
                          className="wiki-source-ext"
                          href={href}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`在新窗口打开来源 ${i + 1}`}
                        >
                          {source.startsWith("raw:") ? "原文页 ↗" : "外链 ↗"}
                        </a>
                      )}
                    </span>
                  </li>
                );
              });
            })()}
          </ol>
        </details>
      </div>

      {page.contradicts.length > 0 && (
        <section className="wiki-contradicts" data-testid="wiki-contradicts">
          <h2>这页里有还没定论的地方</h2>
          <ul>
            {page.contradicts.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </section>
      )}

      {onOpenChat && onOpenPageEvidence && (
        <WikiAskDock
          page={page}
          hidden={hideAskDock}
          dimmed={selectionToolbarActive}
          backendAvailable={backendAvailable}
          readerMode={readerMode}
          bodyRef={bodyRef}
          onOpenChat={onOpenChat}
          onOpenEvidence={onOpenPageEvidence}
        />
      )}

      {onAskSelection && (
        <WikiSelectionToolbar
          bodyRef={bodyRef}
          pageTitle={pageDisplayTitle(page)}
          pageSourcesCount={page.sources.length}
          onActiveChange={setSelectionToolbarActive}
          onAskSelection={onAskSelection}
          onOpenSource={(idx, trigger) => onOpenSource?.(idx, trigger)}
        />
      )}
    </article>
  );
  const setRailSidenoteHover = useCallback((slug: string | null) => {
    const scope = readingRef.current;
    if (!scope) return;
    for (const node of scope.querySelectorAll<HTMLElement>("[data-sidenote-id][data-hover]")) {
      delete node.dataset.hover;
    }
    if (!slug) return;
    for (const node of scope.querySelectorAll<HTMLElement>(`[data-sidenote-id="${CSS.escape(slug)}"]`)) {
      node.dataset.hover = "true";
    }
  }, []);
  // Archival Folio: prose + quiet right margin rail (outline + page notes + clickable AST source pins). Zero floating FABs!
  return (
    <div className="wiki-reading-frame" data-transitioning={isTransitioning || undefined}>
      <div className="wiki-reading" ref={readingRef} data-page-toc={hasMarginRail || undefined}>
        {article}
        {hasMarginRail && (
          <aside
            className="wiki-margin-rail"
            aria-label="本页大纲与源码实证"
            onMouseEnter={() => onPrewarmEvidence?.()}
          >
            {withToc && <PageTocSide {...tocProps} />}
            {marginNotes.length > 0 && (
              <section
                className="wiki-margin-notes"
                data-testid="wiki-margin-notes"
                aria-label="本页页边批注"
              >
                <div className="w-bar wiki-pagetoc-title">
                  <span>PAGE NOTES</span>
                  <span className="num">{marginNotes.length}</span>
                </div>
                <div className="wiki-margin-notes-list">
                  {marginNotes.map((note) => {
                    const isOpen = openMarginNoteSlug === note.slug;
                    return (
                      <div
                        key={note.slug}
                        className={`wiki-margin-note-item${isOpen ? " is-open" : ""}`}
                        data-sidenote-id={note.slug}
                      >
                        <button
                          type="button"
                          className="wiki-margin-note-head"
                          aria-expanded={isOpen}
                          onMouseEnter={() => setRailSidenoteHover(note.slug)}
                          onMouseLeave={() => setRailSidenoteHover(null)}
                          onClick={() =>
                            setOpenMarginNoteSlug((prev) => (prev === note.slug ? null : note.slug))
                          }
                        >
                          <span className="wiki-sidenote-num">{note.num}</span>
                          <span className="wiki-margin-note-title">{note.title}</span>
                          <ChevronDown size={12} className="wiki-margin-note-chevron" aria-hidden="true" />
                        </button>
                        {isOpen && (
                          <div className="wiki-margin-note-detail">
                            <p>{note.detail}</p>
                            <button
                              type="button"
                              className="wiki-margin-note-jump"
                              onClick={() => scrollToWikiFragment(`#${note.refId}`)}
                            >
                              定位正文 [{note.num}] ↵
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
            {marginSources.length > 0 && (
              <section className="wiki-margin-pins" aria-label="源码实证锚点">
                <div className="w-bar wiki-pagetoc-title">
                  <span>SOURCE PINS</span>
                  <span className="num">{page.sources.length}</span>
                </div>
                <div className="w-col">
                  {marginSources.map((pin) => (
                    <button
                      key={`${pin.index}-${pin.ref}`}
                      type="button"
                      className="w-btn wiki-margin-pin-btn"
                      title={`${pin.note} (${pin.ref})`}
                      onClick={(event) => onOpenSource?.(pin.index, event.currentTarget)}
                    >
                      <span className="wiki-margin-pin-note">
                        <span className="w-tag is-faint">[{pin.index + 1}]</span>
                        <span>{pin.note}</span>
                      </span>
                      <span className="w-mono w-trunc wiki-margin-pin-text">
                        ◈ {pin.label} · {pin.meta}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </aside>
        )}
      </div>
    </div>
  );
});

/**
 * 页头紧凑前置阅读（`builds-on`）导览条：
 * 从同一份 `page.relations` 读取直接前置概念，复用 `<Term>` 保留悬停/聚焦卡片与关系 `note`；无前置关系时不占位。
 */
export function PrerequisiteBar({ page }: { page: RegistryEntry }) {
  const items = prerequisiteRelations(page.relations).filter((item) => Boolean(findByAlias(item.id)));
  if (items.length === 0) return null;
  return (
    <nav className="wiki-prereq-bar" data-testid="wiki-prereq-bar" aria-label="前置概念">
      <span className="wiki-prereq-label">先读基础</span>
      <ul className="wiki-prereq-list">
        {items.map((item) => (
          <li key={item.id} className="wiki-prereq-item">
            <Term id={item.id} title={item.note} note={item.note} />
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * 「接着看」由 relations 生成，不再让 agent 手写。
 *
 * 以前它在正文里手写一遍、侧栏的「相关词条」又列一遍无理由的 id，两份对不上，
 * 而且侧栏那份更差（没有理由、没有排序）。现在只有一份真相：每条边的 note。
 */
function WhatsNext({ page }: { page: RegistryEntry }) {
  const groups = groupRelations(page.relations, page.backlinks);
  if (groups.length === 0) return null;
  return (
    <section className="wiki-next" data-testid="wiki-next">
      <h2>接着看</h2>
      {groups.map((g) => (
        <div key={g.title} className="wiki-next-group">
          <h3>
            {g.title}
            <span className="wiki-next-hint">{g.hint}</span>
          </h3>
          <ul>
            {g.items.map((it) => (
              <li key={it.id}>
                <Term id={it.id} />
                <span className="wiki-next-note">{it.note}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
