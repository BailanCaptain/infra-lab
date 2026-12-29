import { ArrowRight, Network, Search, X } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { pageDisplayTitle } from "../../content/wiki/param-display";
import { PRIMARY_READING_PATH, PRIMARY_READING_STOPS } from "../../content/wiki/reading-paths";
import type {
  EvidenceLevel,
  PageOrigin,
  PageType,
  RegistryEntry,
  TocPlacement,
} from "../../content/wiki/refs";
import { groupTocByAct, type TocPart } from "../../content/wiki/toc";

/** Local mirror of the 7-level evidence legend (avoids pulling `Term.tsx -> wiki/index -> wiki-snapshot.js` into HomePage). */
const LEDGER_EVIDENCE_LEVELS = [
  { level: "S", short: "官方文档", long: "官方文档或论文直接支持" },
  { level: "C", short: "源码实证", long: "钉住 commit 的源码行为，可点来源角标核对" },
  { level: "D", short: "推导", long: "由公式、张量形状或并行规则推导得出" },
  { level: "A", short: "教学假设", long: "为讲清楚而作的简化假设，不是上游事实" },
  { level: "I", short: "推断", long: "未被一手来源直接证实，谨慎采信" },
  { level: "M", short: "实测", long: "离线可复现脚本的实测结果" },
  { level: "!", short: "有冲突", long: "版本冲突、实验状态或当前禁配" },
] as const;

export type LedgerMode = "spine-40" | "all" | "params";

/** Lightweight directory entry allowing HomePage + MonographLedger to render without loading `wiki-snapshot.js`. */
export interface LedgerPageEntry {
  readonly id: string;
  readonly title: string;
  readonly shortTitle?: string | undefined;
  readonly displayTitle?: string | undefined;
  readonly summary?: string | undefined;
  readonly aliases?: readonly string[] | undefined;
  readonly type: PageType;
  readonly origin: PageOrigin;
  readonly evidence: EvidenceLevel;
  readonly order: number;
  readonly toc?: TocPlacement | undefined;
  readonly chapters: string[];
  readonly legacyIds?: string[] | undefined;
}

const ACT_META: Readonly<Record<string, { readonly kicker: string; readonly serialPrefix: string }>> = {
  "act-1-model": { kicker: "ACT I", serialPrefix: "I" },
  "act-2-inference": { kicker: "ACT II", serialPrefix: "II" },
  "act-3-scale": { kicker: "ACT III", serialPrefix: "III" },
  "act-4-production": { kicker: "ACT IV", serialPrefix: "IV" },
  "pavilion-cases": { kicker: "PAVILION I", serialPrefix: "P-I" },
  "pavilion-reference": { kicker: "PAVILION II", serialPrefix: "P-II" },
};

const ACT_COMPANIONS: Readonly<Record<string, { label: string; to: string }>> = {
  "act-1-model": { label: "3D 模型探索", to: "/model" },
  "act-3-scale": { label: "3D 硬件探索", to: "/hardware" },
  "act-4-production": { label: "推理工作台", to: "/tools" },
};

/**
 * Multi-page wiki-scene lesson hosts beyond each lesson's primary `.page` in `SCENE_LESSONS`:
 * - `inference-mechanism` embeds in `attention-qkv`, `block-table`, `kv-cache-cpu-offload`, `mlp-residual-norm`, `pd-disaggregation`
 * - `parallel-mechanism` embeds in `pipeline-parallel`, `context-parallel`, `data-parallel`, `expert-parallel`, `sequence-parallel`, `tensor-parallel`
 */
const MULTI_PAGE_SCENE_HOSTS: readonly string[] = [
  "block-table",
  "context-parallel",
  "data-parallel",
  "expert-parallel",
  "kv-cache-cpu-offload",
  "mlp-residual-norm",
  "pd-disaggregation",
  "sequence-parallel",
  "tensor-parallel",
];

/** Primary host pages of embedded `wiki-scene` lessons (kept lightweight to avoid bundling 3D data on HomePage). */
const PRIMARY_SCENE_LESSON_PAGES: readonly string[] = [
  "collective-communication",
  "attention-qkv",
  "glm-5-3-flash",
  "pipeline-parallel",
  "one-request",
];

/** Canonical set of all wiki pages hosting an embedded `wiki-scene` 3D module. */
export const SCENE_3D_PAGE_IDS: ReadonlySet<string> = new Set([
  ...PRIMARY_SCENE_LESSON_PAGES,
  ...MULTI_PAGE_SCENE_HOSTS,
]);

/** 1-to-1 host page mapping for `registeredInteractiveDiagramIds()`. */
const INTERACTIVE_DIAGRAM_HOST_BY_ID: Readonly<Record<string, string>> = {
  "acl-graph-fig-mode-budget": "acl-graph",
  "chunked-prefill-fig-budget-game": "chunked-prefill",
  "context-parallel-fig-interleave-slots": "context-parallel",
  "mem-prof-fig-qwen3-waterfall": "kv-cache-memory-profiling",
  "moe-router-calc-qwen3": "moe",
  "prefix-caching-fig-agent-tree": "prefix-caching",
  "roofline-matmul-intensity": "roofline-and-metrics",
  "speculative-decoding": "speculative-decoding",
  "token-bpe": "token",
};

/** Canonical set of wiki pages hosting a registered 2D interactive diagram sandbox. */
export const INTERACTIVE_DIAGRAM_PAGE_IDS: ReadonlySet<string> = new Set(
  Object.values(INTERACTIVE_DIAGRAM_HOST_BY_ID),
);

/** Canonical set of wiki pages hosting an inline interactive LabSpecimen caliper. */
const LAB_SPECIMEN_PAGE_IDS: ReadonlySet<string> = new Set([
  "kv-cache-memory-profiling",
  "roofline-and-metrics",
  "paged-attention",
  "device-memory",
  "tensor-parallel",
]);

interface LedgerRowItem {
  readonly page: LedgerPageEntry;
  readonly roman: string;
  readonly serial: string;
}

export interface LedgerMicroTag {
  readonly label: string;
  readonly kind: "3d" | "caliper" | "interactive" | "ast" | "param";
}

export function getLedgerMicroTags(
  page: Pick<LedgerPageEntry, "id" | "type" | "evidence">,
): LedgerMicroTag[] {
  const tags: LedgerMicroTag[] = [];
  if (page.type === "param") {
    tags.push({ label: "PARAM", kind: "param" });
  }
  if (LAB_SPECIMEN_PAGE_IDS.has(page.id)) {
    tags.push({ label: "CALIPER", kind: "caliper" });
  }
  if (SCENE_3D_PAGE_IDS.has(page.id)) {
    tags.push({ label: "3D", kind: "3d" });
  }
  if (tags.length < 2 && INTERACTIVE_DIAGRAM_PAGE_IDS.has(page.id)) {
    tags.push({ label: "LAB", kind: "interactive" });
  }
  if (tags.length < 2 && (page.evidence === "C" || page.evidence === "S")) {
    tags.push({ label: "AST", kind: "ast" });
  }
  return tags.slice(0, 2);
}

interface SearchEnrichment {
  readonly summary: string;
  readonly aliases: readonly string[];
}

function matchesQuery(
  page: LedgerPageEntry,
  q: string,
  enrichment?: ReadonlyMap<string, SearchEnrichment> | null,
): boolean {
  if (!q) return true;
  const extra = enrichment?.get(page.id);
  const hay = [
    page.id,
    page.title,
    page.displayTitle ?? "",
    page.shortTitle ?? "",
    page.summary ?? extra?.summary ?? "",
    ...(page.aliases ?? extra?.aliases ?? []),
  ]
    .join(" ")
    .toLowerCase();
  return q
    .split(/\s+/)
    .filter(Boolean)
    .every((tok) => hay.includes(tok));
}

const LEDGER_MODE_STORAGE_KEY = "infra-lab:ledger-mode";
const LEGACY_LEDGER_MODE_STORAGE_KEY = "infer-lab:ledger-mode";
const IS_APPLE_PLATFORM =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const QUICK_SEARCH_SHORTCUT_LABEL = IS_APPLE_PLATFORM ? "⌘K" : "Ctrl K";
const savedLedgerModeByKey = new Map<string, LedgerMode>();
let lastSavedLedgerMode: LedgerMode | null = null;

function isLedgerMode(value: unknown): value is LedgerMode {
  return value === "spine-40" || value === "all" || value === "params";
}

function readStoredLedgerMode(): LedgerMode | null {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return null;
    const raw =
      window.sessionStorage.getItem(LEDGER_MODE_STORAGE_KEY) ??
      window.sessionStorage.getItem(LEGACY_LEDGER_MODE_STORAGE_KEY);
    return isLedgerMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredLedgerMode(mode: LedgerMode): void {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      window.sessionStorage.setItem(LEDGER_MODE_STORAGE_KEY, mode);
    }
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

function resolveInitialLedgerMode(
  initialMode: LedgerMode | undefined,
  locationKey: string | undefined,
  restoreSavedMode: boolean,
): LedgerMode {
  if (initialMode) return initialMode;
  if (restoreSavedMode) {
    if (locationKey) {
      const saved = savedLedgerModeByKey.get(locationKey);
      if (saved) return saved;
    }
    if (lastSavedLedgerMode) return lastSavedLedgerMode;
    const stored = readStoredLedgerMode();
    if (stored) return stored;
  }
  return "spine-40";
}

export const MonographLedger = memo(function MonographLedger({
  pages,
  toc,
  initialMode,
  externalModeRequest,
  locationKey,
  restoreSavedMode = false,
  onPrefetchPage,
}: {
  pages: readonly LedgerPageEntry[];
  toc: readonly TocPart<LedgerPageEntry>[];
  initialMode?: LedgerMode | undefined;
  externalModeRequest?: { readonly mode: LedgerMode; readonly nonce: number } | null | undefined;
  locationKey?: string | undefined;
  restoreSavedMode?: boolean | undefined;
  onPrefetchPage?: ((id: string) => void) | undefined;
}) {
  const [mode, setModeState] = useState<LedgerMode>(() =>
    resolveInitialLedgerMode(initialMode, locationKey, restoreSavedMode),
  );
  const [query, setQuery] = useState("");
  const [searchEnrichment, setSearchEnrichment] = useState<ReadonlyMap<string, SearchEnrichment> | null>(
    null,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const handledExternalNonceRef = useRef<number | null>(null);
  const enrichmentStartedRef = useRef(false);

  const ensureSearchEnrichment = useCallback(() => {
    if (enrichmentStartedRef.current) return;
    // Skip dynamic snapshot load if caller already passed full RegistryEntry objects with summaries.
    if (pages.length > 0 && pages[0]?.summary !== undefined) return;
    enrichmentStartedRef.current = true;
    void import("../../content/wiki/index")
      .then(({ getReaderState }) => {
        const fullPages: readonly RegistryEntry[] = getReaderState().pages;
        const map = new Map<string, SearchEnrichment>();
        for (const p of fullPages) {
          map.set(p.id, { summary: p.summary, aliases: p.aliases });
        }
        setSearchEnrichment(map);
      })
      .catch(() => {
        enrichmentStartedRef.current = false;
      });
  }, [pages]);

  const selectMode = useCallback(
    (next: LedgerMode) => {
      setModeState(next);
      lastSavedLedgerMode = next;
      writeStoredLedgerMode(next);
      if (locationKey) savedLedgerModeByKey.set(locationKey, next);
    },
    [locationKey],
  );

  useEffect(() => {
    if (initialMode) {
      setModeState(initialMode);
    }
  }, [initialMode]);

  useEffect(() => {
    if (!externalModeRequest || handledExternalNonceRef.current === externalModeRequest.nonce) return;
    handledExternalNonceRef.current = externalModeRequest.nonce;
    setQuery("");
    selectMode(externalModeRequest.mode);
  }, [externalModeRequest, selectMode]);

  // Global `/` focuses the ledger filter cleanly when not typing in another field.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[data-testid="wiki-quick-search-dialog"]')) return;
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const actGroups = useMemo(() => groupTocByAct(toc), [toc]);
  const normalizedQuery = query.trim().toLowerCase();

  const { spineByAct, spineCount, paramRows, allByAct } = useMemo(() => {
    const byId = new Map(pages.map((p) => [p.id, p]));
    const params: LedgerRowItem[] = [];
    const byAct: Array<{
      id: string;
      kicker: string;
      label: string;
      title: string;
      blurb: string;
      companion?: { label: string; to: string } | undefined;
      rows: LedgerRowItem[];
    }> = [];

    let globalIdx = 0;
    for (const group of actGroups) {
      const meta = ACT_META[group.act.id] ?? {
        kicker: group.act.kind === "pavilion" ? "PAVILION" : "ACT",
        serialPrefix: "I",
      };
      const actRows: LedgerRowItem[] = [];
      for (const part of group.parts) {
        for (const section of part.sections) {
          for (const page of section.pages) {
            globalIdx += 1;
            const item: LedgerRowItem = {
              page,
              roman: meta.serialPrefix,
              serial: String(globalIdx).padStart(2, "0"),
            };
            actRows.push(item);
            if (page.type === "param" || part.id === "params") {
              params.push(item);
            }
          }
        }
      }
      byAct.push({
        id: group.act.id,
        kicker: meta.kicker,
        label: group.act.label,
        title: group.act.title,
        blurb: group.act.blurb,
        companion: ACT_COMPANIONS[group.act.id],
        rows: actRows,
      });
    }

    let spineIdx = 0;
    const spineActs = PRIMARY_READING_PATH.acts
      .map((act) => {
        const rows: LedgerRowItem[] = [];
        for (const stop of act.stops) {
          spineIdx += 1;
          const page = byId.get(stop.id);
          if (!page) continue;
          rows.push({
            page,
            roman: `M${act.number}`,
            serial: String(spineIdx).padStart(2, "0"),
          });
        }
        return {
          id: act.id,
          number: act.number,
          kicker: `ACT ${String(act.number).padStart(2, "0")}`,
          title: act.title,
          outcome: act.outcome,
          rows,
        };
      })
      .filter((act) => act.rows.length > 0);

    const totalSpine = spineActs.reduce((acc, a) => acc + a.rows.length, 0);
    return { spineByAct: spineActs, spineCount: totalSpine, paramRows: params, allByAct: byAct };
  }, [actGroups, pages]);

  const filteredSearchRows = useMemo(() => {
    if (!normalizedQuery) return null;
    const flat = allByAct.flatMap((a) => a.rows);
    return flat.filter((row) => matchesQuery(row.page, normalizedQuery, searchEnrichment));
  }, [allByAct, normalizedQuery, searchEnrichment]);

  const renderLedgerRow = (item: LedgerRowItem) => {
    const tags = getLedgerMicroTags(item.page);
    return (
      <Link
        key={item.page.id}
        to={`/wiki/${item.page.id}`}
        className="home-ledger-row"
        onMouseEnter={() => onPrefetchPage?.(item.page.id)}
        onFocus={() => onPrefetchPage?.(item.page.id)}
      >
        <span className="home-ledger-num">
          {item.roman} · {item.serial}
        </span>
        <span className="home-ledger-title">{pageDisplayTitle(item.page)}</span>
        <span className="home-ledger-dots" aria-hidden="true" />
        {tags.length > 0 && (
          <span className="home-ledger-badges">
            {tags.map((tag) => (
              <span key={tag.label} className={`home-micro-tag is-${tag.kind}`}>
                {tag.label}
              </span>
            ))}
          </span>
        )}
      </Link>
    );
  };

  return (
    <section
      id="book-directory"
      className="home-ledger-section"
      data-testid="knowledge-topics"
      aria-label="全站章节目录与参数索引"
    >
      <div className="home-ledger-toolbar">
        <div className="home-ledger-nav-cluster">
          <div className="home-ledger-tabs" role="tablist" aria-label="目录视图切换">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "spine-40"}
              className={`home-ledger-tab${mode === "spine-40" ? " is-active" : ""}`}
              onClick={() => selectMode("spine-40")}
            >
              顺读主线
              <span className="home-ledger-count">{spineCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "all"}
              className={`home-ledger-tab${mode === "all" ? " is-active" : ""}`}
              onClick={() => selectMode("all")}
            >
              四幕两馆
              <span className="home-ledger-count">{pages.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "params"}
              className={`home-ledger-tab${mode === "params" ? " is-active" : ""}`}
              onClick={() => selectMode("params")}
            >
              昇腾参数词典
              <span className="home-ledger-count">{paramRows.length}</span>
            </button>
          </div>
          <Link
            to="/wiki?view=graph"
            className="home-ledger-graph-link"
            data-testid="ledger-open-causal-graph"
          >
            <Network size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>导览星图</span>
          </Link>
        </div>

        <label className="home-ledger-filter">
          <Search size={13} strokeWidth={1.75} aria-hidden="true" className="home-ledger-filter-icon" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onFocus={ensureSearchEnrichment}
            onChange={(e) => {
              ensureSearchEnrichment();
              setQuery(e.target.value);
            }}
            placeholder="筛选章节、算子或参数 (按 / 聚焦)…"
            aria-label="筛选章节、算子或参数"
          />
          {query ? (
            <button
              type="button"
              className="home-ledger-clear"
              aria-label="清空筛选词"
              onClick={() => setQuery("")}
            >
              <X size={12} aria-hidden="true" />
            </button>
          ) : (
            <kbd className="optical-kbd">/</kbd>
          )}
        </label>
      </div>

      {filteredSearchRows ? (
        <div className="home-ledger-search-results">
          <p className="home-ledger-meta" role="status">
            全库匹配 {filteredSearchRows.length} / {pages.length} 篇
          </p>
          {filteredSearchRows.length > 0 ? (
            <div className="home-ledger-grid">{filteredSearchRows.map(renderLedgerRow)}</div>
          ) : (
            <p className="home-ledger-empty">
              未匹配到「{query.trim()}」，可尝试缩写（如 KV、MLA、HCCL、ACLGraph）或按{" "}
              {QUICK_SEARCH_SHORTCUT_LABEL} 检索全文。
            </p>
          )}
        </div>
      ) : mode === "spine-40" ? (
        <div className="home-ledger-acts" data-testid="home-spine40-ledger">
          <div className="home-spine-banner">
            <div className="home-spine-banner-copy">
              <span className="home-spine-banner-kicker">
                八幕 · {PRIMARY_READING_STOPS.length} 篇零逆序顺读主干
              </span>
              <p className="home-spine-banner-lead">
                {PRIMARY_READING_PATH.title}：
                {PRIMARY_READING_PATH.subtitle.replace(/^八幕\s*40\s*篇[^：:]*[：:]\s*/, "")}
              </p>
            </div>
            <div className="home-spine-banner-actions">
              {PRIMARY_READING_STOPS[0] && (
                <Link
                  to={`/wiki/${PRIMARY_READING_STOPS[0].id}`}
                  className="home-ledger-act-link is-primary"
                  data-testid="reading-path-start"
                >
                  <span>从第 1 站开始</span>
                  <ArrowRight size={12} aria-hidden="true" />
                </Link>
              )}
              <Link
                to="/wiki?view=graph&mode=spine-40"
                className="home-ledger-act-link"
                data-testid="ledger-open-spine40-graph"
              >
                <Network size={12} aria-hidden="true" />
                <span>40 站星轨图</span>
              </Link>
            </div>
          </div>
          {spineByAct.map((act) => (
            <section
              key={act.id}
              id={`spine-${act.id}`}
              className="home-ledger-act"
              data-testid={`reading-path-act-${act.number}`}
            >
              <header className="home-ledger-act-head">
                <div className="home-ledger-act-title-wrap">
                  <span className="home-ledger-act-roman">{act.kicker}</span>
                  <h2 className="home-ledger-act-title">{act.title}</h2>
                  <span className="home-ledger-act-count">{act.rows.length} 篇</span>
                </div>
                <div className="home-ledger-act-right">
                  <span className="home-ledger-act-blurb">{act.outcome}</span>
                </div>
              </header>
              <div className="home-ledger-grid">{act.rows.map(renderLedgerRow)}</div>
            </section>
          ))}
        </div>
      ) : mode === "params" ? (
        <div className="home-ledger-grid">{paramRows.map(renderLedgerRow)}</div>
      ) : (
        <div className="home-ledger-acts">
          {allByAct.map((act) => (
            <section key={act.id} id={`home-${act.id}`} className="home-ledger-act">
              <header className="home-ledger-act-head">
                <div className="home-ledger-act-title-wrap">
                  <span className="home-ledger-act-roman">{act.kicker}</span>
                  <h2 className="home-ledger-act-title">
                    {act.label} · {act.title}
                  </h2>
                  <span className="home-ledger-act-count">{act.rows.length} 篇</span>
                </div>
                <div className="home-ledger-act-right">
                  <span className="home-ledger-act-blurb">{act.blurb}</span>
                  {act.companion && (
                    <Link to={act.companion.to} className="home-ledger-act-link">
                      <span>{act.companion.label}</span>
                      <ArrowRight size={12} aria-hidden="true" />
                    </Link>
                  )}
                </div>
              </header>
              <div className="home-ledger-grid">{act.rows.map(renderLedgerRow)}</div>
            </section>
          ))}
        </div>
      )}

      <details className="reader-evidence-guide">
        <summary>如何理解内容的证据等级</summary>
        <dl className="wiki-evidence-legend" data-testid="evidence-legend">
          {LEDGER_EVIDENCE_LEVELS.map((e) => (
            <div key={e.level}>
              <dt>
                <span className="wiki-evidence" data-level={e.level}>
                  {e.level}
                </span>
                {e.short}
              </dt>
              <dd>{e.long}</dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
});
