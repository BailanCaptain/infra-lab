import "../../design/constellation.css";
import precomputedConstellationCoords from "virtual:wiki-constellation-layout";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Circle,
  Crosshair,
  Eye,
  EyeOff,
  Minus,
  Network,
  Plus,
  RotateCcw,
  Search,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  buildRevision,
  ensureWikiGraph,
  getLoadedPageRevisions,
  getReaderState,
  getWikiGraph,
  type ReaderGraph,
  resolveCanonicalPageId,
  subscribeReader,
  type WikiGraphEdge,
} from "../../content/wiki/index";
import { pageDisplayTitle, pageShortTitle } from "../../content/wiki/param-display";
import {
  PRIMARY_READING_PATH,
  PRIMARY_READING_STOP_IDS,
  PRIMARY_READING_STOP_SET,
} from "../../content/wiki/reading-paths";
import {
  type Backlink,
  INVERSE_KIND,
  isSymmetric,
  type RegistryEntry,
  type Relation,
} from "../../content/wiki/refs";
import { neighborhood } from "../../content/wiki/relations";
import { buildToc, type TocPart } from "../../content/wiki/toc";
import {
  CausalConstellationStage,
  type ConstellationCameraHandle,
  ParamBlastRadiusAstrolabe,
  Spine40OrbitalStage,
} from "./CausalConstellationStage";
import {
  buildConstellationLayout,
  CONSTELLATION_SECTORS,
  type ConstellationSectorId,
  DEFAULT_PARAM_HUB_IDS,
  isReferenceArchiveEntry,
} from "./causalConstellationLayout";
import { computeSpine40Progress, togglePageRead, useReadingProgress } from "./readingProgressStore";
import { appendFromPageToExperienceRoute } from "./WikiLink";

export type GraphFilterMode = "all" | "spine-40" | "params";

export type CausalFoundationKind = "builds-on" | "variant-of";
export type CausalDependentKind = "enables" | "has-variant";
export type CausalSiblingKind = "conflicts-with" | "alternative-to";

export interface CausalNeighborItem<K extends string = string> {
  readonly id: string;
  readonly kind: K;
  readonly note: string;
}

export interface EnrichedCausalNeighborhood {
  readonly foundations: CausalNeighborItem<CausalFoundationKind>[];
  readonly dependents: CausalNeighborItem<CausalDependentKind>[];
  readonly siblings: CausalNeighborItem<CausalSiblingKind>[];
}

export const PARAM_HUB_IDS: ReadonlySet<string> = DEFAULT_PARAM_HUB_IDS;

export function isParamBlastRadiusPage(page: Pick<RegistryEntry, "id" | "type">): boolean {
  return page.type === "param" || PARAM_HUB_IDS.has(page.id);
}

const SPINE_ACT_SHORT_TITLES: Readonly<
  Record<string, { readonly shortTitle: string; readonly colorVar: string }>
> = {
  "act-1-text-to-matrix": { shortTitle: "01 文本成阵", colorVar: "var(--cosmos-s-model)" },
  "act-2-context-in-layer": { shortTitle: "02 层内读前文", colorVar: "var(--cosmos-s-model)" },
  "act-3-next-token": { shortTitle: "03 选词", colorVar: "var(--cosmos-s-model)" },
  "act-4-forward-to-dialogue": { shortTitle: "04 真实对话", colorVar: "var(--cosmos-s-infer)" },
  "act-5-shared-machine": { shortTitle: "05 同机并发", colorVar: "var(--cosmos-s-infer)" },
  "act-6-memory-and-chip": { shortTitle: "06 显存与芯片", colorVar: "var(--cosmos-s-scale)" },
  "act-7-multi-device-division": { shortTitle: "07 多卡分工", colorVar: "var(--cosmos-s-scale)" },
  "act-8-production-and-evidence": { shortTitle: "08 起服与排障", colorVar: "var(--cosmos-s-prod)" },
};

const SPINE_40_STAGES: ReadonlyArray<{
  readonly id: string;
  readonly title: string;
  readonly shortTitle: string;
  readonly subtitle: string;
  readonly ids: readonly string[];
  readonly offset: number;
  readonly colorVar: string;
}> = (() => {
  let cursor = 1;
  return PRIMARY_READING_PATH.acts.map((act) => {
    const meta = SPINE_ACT_SHORT_TITLES[act.id] ?? {
      shortTitle: `${String(act.number).padStart(2, "0")} 第 ${act.number} 幕`,
      colorVar: "var(--cosmos-s-model)",
    };
    const ids = act.stops.map((s) => s.id);
    const offset = cursor;
    cursor += ids.length;
    return {
      id: act.id,
      title: act.title,
      shortTitle: meta.shortTitle,
      subtitle: act.outcome,
      ids,
      offset,
      colorVar: meta.colorVar,
    };
  });
})();

interface ParamQuickMeta {
  readonly flag: string;
  readonly tag: string;
  readonly trap: string;
  readonly toolLabel: string;
  readonly toolHref: string;
}

const PARAM_HUB_META: Readonly<Record<string, ParamQuickMeta>> = {
  "kv-cache-memory-profiling": {
    flag: "--gpu-memory-utilization",
    tag: "显存总闸门",
    trap: "910B3 上盲调至 0.95+ 极易在 ACLGraph 录图期挤爆 1−u 余量触发 OOM；预留不足时也会直接卡死单条 max-model-len 准入。",
    toolLabel: "带入推理工作台试算 →",
    toolHref: "#/tools",
  },
  "core-cli-params": {
    flag: "--max-num-batched-tokens / --max-model-len",
    tag: "批预算与并发",
    trap: "昇腾 v0.34.0 未显式传 --max-num-batched-tokens 时按 6 分支规则自动回落（并非固定 2048），照搬 GPU 脚本易致 TTFT/ITL 失衡。",
    toolLabel: "带入推理工作台校验 →",
    toolHref: "#/tools?stage=deploy",
  },
  "acl-graph": {
    flag: "ACLGraph / cudagraph_mode",
    tag: "Host 下发加速",
    trap: "若残留旧版 --enforce-eager 会彻底关闭静态图重放导致 Decode 吞吐腰斩；动态算子会触发 PIECEWISE 断图。",
    toolLabel: "带入推理工作台校验 →",
    toolHref: "#/tools?stage=deploy",
  },
  "hccl-buffer": {
    flag: "HCCL_BUFFSIZE / hccl_buffer",
    tag: "通信区显存",
    trap: "多卡日志刷屏 EI0006 通信超时往往是次生假象——真正首错常是某张 Rank 先因通信区或录图余量超支 OOM 退出。",
    toolLabel: "查看推理排障总纲 →",
    toolHref: "#/wiki/inference-troubleshooting",
  },
  "ascend-config-system": {
    flag: "--additional-config",
    tag: "三层覆盖规则",
    trap: "命令行参数、--additional-config JSON 与环境变量存在覆盖优先级差异；升级 v0.34.0 时残留已删旧键会直接启动硬报错。",
    toolLabel: "带入推理工作台核验 →",
    toolHref: "#/tools?stage=deploy",
  },
  "npugraph-ex": {
    flag: "npugraph_ex / 编译图融合",
    tag: "图内算子融合",
    trap: "融合规则受 dtype 与形状约束；在 310P 等不支持 npugraph_ex 的卡型上强开会直接触发启动拦截。",
    toolLabel: "带入推理工作台校验 →",
    toolHref: "#/tools?stage=deploy",
  },
  "cpu-binding": {
    flag: "CPU 绑核 / NUMA 亲和",
    tag: "Host 派发延迟",
    trap: "跨 NUMA 远端访存会拖慢 Worker 张量准备与算子下发，在小批 Decode 下直接放大卡间等待空泡。",
    toolLabel: "带入推理工作台校验 →",
    toolHref: "#/tools?stage=deploy",
  },
  "ascend-env-and-serve": {
    flag: "ASCEND_RT_VISIBLE_DEVICES / --shm-size",
    tag: "容器起服基线",
    trap: "Atlas A3 双 Die 卡须成对映射裸片并调大 --shm-size；容器内存不足触发的 Exit 137 (-9) 常被误判为 NPU OOM。",
    toolLabel: "带入推理工作台校验 →",
    toolHref: "#/tools?stage=deploy",
  },
};

function cleanShortName(entry: RegistryEntry): string {
  const short = pageShortTitle(entry).trim();
  if (entry.type === "param") {
    const dotIdx = short.lastIndexOf(".");
    return dotIdx > 0 && dotIdx < short.length - 2 ? short.slice(dotIdx + 1) : short;
  }
  return short;
}

function deriveParamQuickMeta(entry: RegistryEntry): ParamQuickMeta {
  const hub = PARAM_HUB_META[entry.id];
  if (hub) return hub;

  const s = `${entry.title} ${entry.summary}`;
  const isLegacy = /旧版|已移除|历史回退|v0\.23\.0|曾用于/.test(s);
  const tag = isLegacy
    ? "历史/迁移键"
    : /STAIR|eplb|replica|balance/i.test(s)
      ? "STAIR 专家均衡"
      : /compilation|super_kernel|fuse|graph/i.test(s)
        ? "图编译开关"
        : /kv|offload|pcp|dcp|sfa/i.test(s)
          ? "KV 与长序列"
          : "细粒度开关";
  const trap = isLegacy
    ? `版本迁移风险：${entry.summary}（升级 v0.34.0 请先对照版本升级基线并在推理工作台核验）。`
    : `调参边界：${entry.summary}`;
  return {
    flag: cleanShortName(entry),
    tag,
    trap,
    toolLabel: isLegacy ? "查看版本升级基线 →" : "带入推理工作台校验 →",
    toolHref: isLegacy ? "#/wiki/v034-release-baseline" : "#/tools?stage=deploy",
  };
}

function isSecondaryReferenceEntry(entry: RegistryEntry | undefined): boolean {
  if (!entry) return false;
  return entry.type === "source" || entry.type === "pr" || entry.origin === "chat";
}

function matchesSearchQuery(entry: RegistryEntry, rawQuery: string): boolean {
  const q = rawQuery.trim().toLocaleLowerCase();
  if (!q) return true;
  const hubMeta = PARAM_HUB_META[entry.id];
  return [
    entry.id,
    entry.title,
    pageDisplayTitle(entry),
    entry.summary,
    ...(hubMeta ? [hubMeta.flag, hubMeta.tag, hubMeta.trap] : []),
    ...entry.aliases,
  ].some((field) => field.toLocaleLowerCase().includes(q));
}

export function resolveAlignedGraphEdges(options: {
  readonly revision: string;
  readonly mode: "build" | "local";
  readonly pages: readonly RegistryEntry[];
  readonly skipped?: ReadonlySet<string> | undefined;
  readonly graph: ReaderGraph | undefined;
  readonly fallbackRevision?: string | undefined;
  readonly pageRevisions?: ReadonlyMap<string, string> | undefined;
}): { readonly ready: boolean; readonly edges: WikiGraphEdge[] } {
  const { revision, mode, pages, skipped, graph, fallbackRevision, pageRevisions } = options;
  const graphMatchesExact = Boolean(graph && graph.revision === revision);
  const graphMatchesFallback = Boolean(
    graph && mode === "local" && fallbackRevision && graph.revision === fallbackRevision,
  );
  const graphUsable = graphMatchesExact || graphMatchesFallback;
  const liveHydratedIds = new Set<string>();
  const rawEdges: WikiGraphEdge[] = [];

  if (mode === "local") {
    const targetRev = graphUsable ? graph!.revision : revision;
    for (const page of pages) {
      if (page.relations.length > 0) {
        const pageRev = pageRevisions?.get(page.id);
        if (pageRevisions && pageRev !== targetRev) continue;
        liveHydratedIds.add(page.id);
        for (const rel of page.relations) {
          rawEdges.push({ from: page.id, to: rel.to, kind: rel.kind, note: rel.note });
        }
      }
    }
  }

  if (graphUsable) {
    for (const edge of graph!.edges) {
      if (!liveHydratedIds.has(edge.from)) rawEdges.push(edge);
    }
  } else if (rawEdges.length === 0) {
    return { ready: false, edges: [] };
  }

  // Build O(1) canonical endpoint lookup preserving exact precedence (canonical id before legacyIds, honoring skipped).
  const canonicalByRouteId = new Map<string, string>();
  for (const page of pages) {
    if (skipped?.has(page.id)) continue;
    canonicalByRouteId.set(page.id, page.id);
  }
  for (const page of pages) {
    for (const legacyId of page.legacyIds ?? []) {
      if (!legacyId || skipped?.has(legacyId) || canonicalByRouteId.has(legacyId)) continue;
      canonicalByRouteId.set(legacyId, page.id);
    }
  }

  const seen = new Set<string>();
  const normalized: WikiGraphEdge[] = [];
  for (const edge of rawEdges) {
    const from = canonicalByRouteId.get(edge.from);
    const to = canonicalByRouteId.get(edge.to);
    if (!from || !to || from === to) continue;
    const key = `${from}\0${to}\0${edge.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push({ from, to, kind: edge.kind, note: edge.note });
  }
  return {
    ready: Boolean(graphUsable || (mode === "local" && liveHydratedIds.size > 0)),
    edges: normalized,
  };
}

/** 统计单向有向边与去重对称边总数，绝不把声明边与反向边相加重复计数 */
export function countUniqueCausalEdges(edges: readonly WikiGraphEdge[]): number {
  const seen = new Set<string>();
  for (const e of edges) {
    if (isSymmetric(e.kind)) {
      const [a, b] = e.from < e.to ? [e.from, e.to] : [e.to, e.from];
      seen.add(`sym\0${a}\0${b}\0${e.kind}`);
    } else {
      seen.add(`dir\0${e.from}\0${e.to}\0${e.kind}`);
    }
  }
  return seen.size;
}

export function buildCausalNeighborhood(
  focusId: string,
  normalizedEdges: readonly WikiGraphEdge[],
): EnrichedCausalNeighborhood {
  const outRelations: Relation[] = [];
  const inBacklinks: Backlink[] = [];
  const foundationKinds = new Map<string, CausalFoundationKind>();
  const dependentKinds = new Map<string, CausalDependentKind>();
  const siblingKinds = new Map<string, CausalSiblingKind>();

  for (const edge of normalizedEdges) {
    if (edge.from === focusId) {
      outRelations.push({ to: edge.to, kind: edge.kind, note: edge.note });
      if (edge.kind === "builds-on" || edge.kind === "variant-of") {
        if (!foundationKinds.has(edge.to)) foundationKinds.set(edge.to, edge.kind);
      } else if (edge.kind === "conflicts-with" || !siblingKinds.has(edge.to)) {
        siblingKinds.set(edge.to, edge.kind);
      }
    } else if (edge.to === focusId) {
      const inv = INVERSE_KIND[edge.kind];
      inBacklinks.push({ from: edge.from, kind: inv, note: edge.note });
      if (inv === "enables" || inv === "has-variant") {
        if (!dependentKinds.has(edge.from)) dependentKinds.set(edge.from, inv);
      } else if (edge.kind === "conflicts-with" || !siblingKinds.has(edge.from)) {
        siblingKinds.set(edge.from, edge.kind === "conflicts-with" ? "conflicts-with" : "alternative-to");
      }
    }
  }

  const base = neighborhood(outRelations, inBacklinks);
  return {
    foundations: base.foundations.map((item) => ({
      id: item.id,
      kind: foundationKinds.get(item.id) ?? "builds-on",
      note: item.note,
    })),
    dependents: base.dependents.map((item) => ({
      id: item.id,
      kind: dependentKinds.get(item.id) ?? "enables",
      note: item.note,
    })),
    siblings: base.siblings.map((item) => ({
      id: item.id,
      kind: siblingKinds.get(item.id) ?? "alternative-to",
      note: item.note,
    })),
  };
}

function matchesGraphFilter(page: RegistryEntry, filter: GraphFilterMode): boolean {
  if (filter === "spine-40") return PRIMARY_READING_STOP_SET.has(page.id);
  if (filter === "params") return isParamBlastRadiusPage(page);
  return true;
}

export function resolveGraphFocus(options: {
  readonly requestedFocusId?: string | undefined;
  readonly filter: GraphFilterMode;
  readonly pages: readonly RegistryEntry[];
  readonly toc: readonly TocPart<RegistryEntry>[];
  readonly skipped?: ReadonlySet<string> | undefined;
}): { readonly focusId: string | undefined; readonly missingRequestedId: string | undefined } {
  const { requestedFocusId, filter, pages, toc, skipped } = options;
  const trimmed = requestedFocusId?.trim();
  let filteredOutValidPage = false;
  if (trimmed) {
    const resolved = resolveCanonicalPageId(pages, trimmed, skipped);
    if (resolved) {
      const resolvedEntry = pages.find((p) => p.id === resolved);
      if (filter !== "params" || (resolvedEntry && matchesGraphFilter(resolvedEntry, filter))) {
        return { focusId: resolved, missingRequestedId: undefined };
      }
      filteredOutValidPage = true;
    }
  }
  const ordered = toc.flatMap((part) => part.sections.flatMap((sec) => sec.pages));
  const pool = ordered.length > 0 ? ordered : pages;
  const preferredIds =
    filter === "params"
      ? ["core-cli-params", "acl-graph", "kv-cache-memory-profiling", "ascend-env-and-serve"]
      : ["kv-cache", "request-overview", "paged-attention", "core-cli-params"];
  for (const candidate of preferredIds) {
    const match = pool.find((p) => p.id === candidate);
    if (match && matchesGraphFilter(match, filter)) {
      return {
        focusId: candidate,
        missingRequestedId: filteredOutValidPage ? undefined : trimmed || undefined,
      };
    }
  }
  const firstMatching =
    filter === "all"
      ? (pool.find((p) => matchesGraphFilter(p, filter)) ?? pool[0])
      : pool.find((p) => matchesGraphFilter(p, filter));
  return {
    focusId: firstMatching?.id,
    missingRequestedId: filteredOutValidPage ? undefined : trimmed || undefined,
  };
}

function FloatingSpecimenCard({
  focusPage,
  sectorLabel,
  causal,
  pagesById,
  canonicalReadIds,
  onSelectNeighbor,
  onHoverNeighbor,
  onCenterNode,
  onToggleRead,
  onClose,
}: {
  readonly focusPage: RegistryEntry;
  readonly sectorLabel: string | undefined;
  readonly causal: EnrichedCausalNeighborhood;
  readonly pagesById: ReadonlyMap<string, RegistryEntry>;
  readonly canonicalReadIds: ReadonlySet<string>;
  readonly onSelectNeighbor: (id: string) => void;
  readonly onHoverNeighbor: (id: string | null) => void;
  readonly onCenterNode: (id: string) => void;
  readonly onToggleRead: (id: string) => void;
  readonly onClose: () => void;
}) {
  const [expandedForId, setExpandedForId] = useState<string | null>(null);
  const expandAll = expandedForId === focusPage.id;

  const isRead = canonicalReadIds.has(focusPage.id);
  const isSpine = PRIMARY_READING_STOP_SET.has(focusPage.id);
  const isParamHub = isParamBlastRadiusPage(focusPage);

  const prioritize = <K extends string>(items: readonly CausalNeighborItem<K>[]) => {
    const rankOf = (id: string): number => {
      if (PRIMARY_READING_STOP_SET.has(id)) return 0;
      const entry = pagesById.get(id);
      if (!entry) return 2;
      if (isReferenceArchiveEntry(entry) || isSecondaryReferenceEntry(entry)) return 2;
      return 1;
    };
    const ordered = [...items].sort((a, b) => rankOf(a.id) - rankOf(b.id));
    return expandAll ? ordered : ordered.slice(0, 5);
  };

  const shownFoundations = prioritize(causal.foundations);
  const shownDependents = prioritize(causal.dependents);
  const hiddenCount =
    causal.foundations.length - shownFoundations.length + (causal.dependents.length - shownDependents.length);

  return (
    <aside
      className="constellation-specimen-card"
      data-testid="constellation-specimen-bar"
      aria-label="当前星标详情卡"
    >
      <div className="constellation-specimen-head" data-testid={`focus-node-${focusPage.id}`}>
        <div className="constellation-specimen-badges">
          {sectorLabel && <span className="constellation-specimen-badge">{sectorLabel}</span>}
          {isSpine && (
            <span className="constellation-specimen-badge is-core" data-testid="focus-spine40-badge">
              顺读 40
            </span>
          )}
          {isParamHub && <span className="constellation-specimen-badge">调参枢纽</span>}
        </div>
        <div className="constellation-specimen-actions">
          <button
            type="button"
            className="constellation-icon-btn"
            data-testid="focus-read-toggle"
            aria-pressed={isRead}
            title={isRead ? "取消已读标记" : "标记为已读"}
            onClick={() => onToggleRead(focusPage.id)}
          >
            {isRead ? <CheckCircle2 size={13} aria-hidden="true" /> : <Circle size={13} aria-hidden="true" />}
            <span>{isRead ? "已读" : "标记已读"}</span>
          </button>
          <button
            type="button"
            className="constellation-icon-btn"
            aria-label="收起详情卡"
            title="收起详情卡"
            onClick={onClose}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="constellation-specimen-body">
        <h2 className="constellation-specimen-title">{pageDisplayTitle(focusPage)}</h2>
        <p className="constellation-specimen-summary">{focusPage.summary}</p>

        {shownFoundations.length > 0 && (
          <div className="constellation-neighbor-group">
            <div className="constellation-neighbor-heading is-up">
              <span>先读地基 → 当前</span>
              <span>{causal.foundations.length}</span>
            </div>
            <div className="constellation-neighbor-chips" style={{ flexDirection: "column" }}>
              {shownFoundations.map((item) => {
                const target = pagesById.get(item.id);
                const label = target ? cleanShortName(target) : item.id;
                return (
                  <button
                    key={`up-${item.id}`}
                    type="button"
                    className="constellation-neighbor-chip is-up"
                    data-testid={`causal-focus-${item.id}`}
                    title={`${label}：${item.note}`}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "stretch",
                      gap: "2px",
                      width: "100%",
                      padding: "6px 9px",
                    }}
                    onMouseEnter={() => onHoverNeighbor(item.id)}
                    onMouseLeave={() => onHoverNeighbor(null)}
                    onFocus={() => onHoverNeighbor(item.id)}
                    onBlur={() => onHoverNeighbor(null)}
                    onClick={() => onSelectNeighbor(item.id)}
                  >
                    <span
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "6px",
                        width: "100%",
                      }}
                    >
                      <strong style={{ color: "var(--cosmos-ink)", fontWeight: 600 }}>{label}</strong>
                      <span
                        style={{
                          color: "var(--cosmos-up)",
                          fontSize: "10px",
                          fontFamily: "var(--font-mono)",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {item.kind === "variant-of" ? "变体基座 →" : "前置 →"}
                      </span>
                    </span>
                    {item.note && (
                      <span
                        className="constellation-neighbor-note"
                        data-testid={`causal-note-${item.id}`}
                        style={{
                          color: "var(--cosmos-ink-muted)",
                          fontSize: "11px",
                          lineHeight: 1.42,
                          fontWeight: 400,
                        }}
                      >
                        {item.note}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {shownDependents.length > 0 && (
          <div className="constellation-neighbor-group">
            <div className="constellation-neighbor-heading is-down">
              <span>当前 → 牵动下游</span>
              <span>{causal.dependents.length}</span>
            </div>
            <div className="constellation-neighbor-chips" style={{ flexDirection: "column" }}>
              {shownDependents.map((item) => {
                const target = pagesById.get(item.id);
                const label = target ? cleanShortName(target) : item.id;
                return (
                  <button
                    key={`dn-${item.id}`}
                    type="button"
                    className="constellation-neighbor-chip is-down"
                    data-testid={`causal-focus-${item.id}`}
                    title={`${label}：${item.note}`}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "stretch",
                      gap: "2px",
                      width: "100%",
                      padding: "6px 9px",
                    }}
                    onMouseEnter={() => onHoverNeighbor(item.id)}
                    onMouseLeave={() => onHoverNeighbor(null)}
                    onFocus={() => onHoverNeighbor(item.id)}
                    onBlur={() => onHoverNeighbor(null)}
                    onClick={() => onSelectNeighbor(item.id)}
                  >
                    <span
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "6px",
                        width: "100%",
                      }}
                    >
                      <strong style={{ color: "var(--cosmos-ink)", fontWeight: 600 }}>{label}</strong>
                      <span
                        style={{
                          color: "var(--cosmos-down)",
                          fontSize: "10px",
                          fontFamily: "var(--font-mono)",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {item.kind === "has-variant" ? "→ 衍生变体" : "→ 下游"}
                      </span>
                    </span>
                    {item.note && (
                      <span
                        className="constellation-neighbor-note"
                        data-testid={`causal-note-${item.id}`}
                        style={{
                          color: "var(--cosmos-ink-muted)",
                          fontSize: "11px",
                          lineHeight: 1.42,
                          fontWeight: 400,
                        }}
                      >
                        {item.note}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {causal.siblings.length > 0 && (
          <div className="constellation-neighbor-group" data-testid="causal-sub-siblings">
            <div className="constellation-neighbor-heading is-conflict">
              <span>互斥 / 替代</span>
              <span>{causal.siblings.length}</span>
            </div>
            <div className="constellation-neighbor-chips" style={{ flexDirection: "column" }}>
              {causal.siblings.map((item) => {
                const target = pagesById.get(item.id);
                const label = target ? cleanShortName(target) : item.id;
                return (
                  <button
                    key={`sib-${item.id}`}
                    type="button"
                    className="constellation-neighbor-chip is-conflict"
                    data-relation-kind={item.kind}
                    title={`${label}：${item.note}`}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "stretch",
                      gap: "2px",
                      width: "100%",
                      padding: "6px 9px",
                    }}
                    onMouseEnter={() => onHoverNeighbor(item.id)}
                    onMouseLeave={() => onHoverNeighbor(null)}
                    onFocus={() => onHoverNeighbor(item.id)}
                    onBlur={() => onHoverNeighbor(null)}
                    onClick={() => onSelectNeighbor(item.id)}
                  >
                    <span
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "6px",
                        width: "100%",
                      }}
                    >
                      <strong style={{ color: "var(--cosmos-ink)", fontWeight: 600 }}>{label}</strong>
                      <span
                        style={{
                          color: "var(--cosmos-conflict)",
                          fontSize: "10px",
                          fontFamily: "var(--font-mono)",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {item.kind === "conflicts-with" ? "互斥" : "替代"}
                      </span>
                    </span>
                    {item.note && (
                      <span
                        className="constellation-neighbor-note"
                        data-testid={`causal-note-${item.id}`}
                        style={{
                          color: "var(--cosmos-ink-muted)",
                          fontSize: "11px",
                          lineHeight: 1.42,
                          fontWeight: 400,
                        }}
                      >
                        {item.note}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {(hiddenCount > 0 || expandAll) && (
          <button
            type="button"
            className="constellation-icon-btn"
            data-testid="toggle-extra-dependents"
            onClick={() => setExpandedForId((prev) => (prev === focusPage.id ? null : focusPage.id))}
          >
            {expandAll ? "收起其余邻接星标" : `展开其余 ${hiddenCount} 个邻接星标`}
          </button>
        )}
      </div>

      <div className="constellation-specimen-foot">
        <button
          type="button"
          className="constellation-icon-btn"
          title="平滑居中放大当前星标"
          onClick={() => onCenterNode(focusPage.id)}
        >
          <Crosshair size={13} aria-hidden="true" />
          <span>居中聚焦</span>
        </button>
        <Link
          className="constellation-specimen-cta"
          data-testid="focus-read-article"
          to={`/wiki/${focusPage.id}`}
        >
          阅读全文 <ArrowRight size={13} aria-hidden="true" />
        </Link>
      </div>
    </aside>
  );
}

function GalaxyPanoramicGuideCard({
  visiblePageCount,
  pageCount,
  edgeCount,
  pagesById,
  onPickHub,
}: {
  readonly visiblePageCount: number;
  readonly pageCount: number;
  readonly edgeCount: number;
  readonly pagesById: ReadonlyMap<string, RegistryEntry>;
  readonly onPickHub: (id: string) => void;
}) {
  const quickHubs = useMemo(() => {
    const curated = ["kv-cache", "paged-attention", "acl-graph"];
    return curated.map((id) => pagesById.get(id)).filter((entry): entry is RegistryEntry => Boolean(entry));
  }, [pagesById]);

  return (
    <aside
      className="constellation-specimen-card is-guide"
      data-testid="constellation-specimen-bar"
      aria-label="全景星图导览"
    >
      <div className="constellation-specimen-head">
        <div className="constellation-specimen-badges">
          <span className="constellation-specimen-badge is-core">星象全景</span>
          <span className="constellation-specimen-badge">
            {visiblePageCount < pageCount ? `${visiblePageCount}/${pageCount} 篇` : `${pageCount} 篇`} ·{" "}
            {edgeCount.toLocaleString()} 边
          </span>
        </div>
      </div>
      <div className="constellation-specimen-body">
        <p className="constellation-guide-copy">
          悬停星标预览 1-hop 因果弧，点击锁定详情；滚轮缩放或拖拽星标微调拓扑，点击空白星空返回全景。
        </p>
        {quickHubs.length > 0 && (
          <div className="constellation-guide-hubs">
            <span className="constellation-guide-label">快速聚焦枢纽</span>
            <div className="constellation-neighbor-chips">
              {quickHubs.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="constellation-neighbor-chip is-down"
                  onClick={() => onPickHub(entry.id)}
                >
                  {cleanShortName(entry)}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

function Spine40RoadmapView({
  pagesById,
  nodeQuery,
  canonicalReadIds,
  onToggleRead,
  onInspectInFlow,
  onClearQuery,
}: {
  pagesById: ReadonlyMap<string, RegistryEntry>;
  nodeQuery: string;
  canonicalReadIds: ReadonlySet<string>;
  onToggleRead: (id: string) => void;
  onInspectInFlow: (id: string) => void;
  onClearQuery: () => void;
}) {
  const recommendedId = PRIMARY_READING_STOP_IDS.find((id) => pagesById.has(id) && !canonicalReadIds.has(id));
  const trimmed = nodeQuery.trim();

  const stageSections = useMemo(
    () =>
      SPINE_40_STAGES.map((stage) => {
        const items = stage.ids
          .map((id, idx) => ({ id, orderNum: stage.offset + idx, entry: pagesById.get(id) }))
          .filter((item): item is { id: string; orderNum: number; entry: RegistryEntry } =>
            Boolean(item.entry && matchesSearchQuery(item.entry, nodeQuery)),
          );
        const readInStage = stage.ids.filter((id) => canonicalReadIds.has(id)).length;
        return { stage, items, readInStage, totalInStage: stage.ids.length };
      }).filter((sec) => sec.items.length > 0),
    [pagesById, nodeQuery, canonicalReadIds],
  );

  const visibleCount = stageSections.reduce((acc, s) => acc + s.items.length, 0);

  return (
    <section
      className="wiki-roadmap-shell"
      data-testid="wiki-spine40-roadmap"
      aria-label="八幕 40 篇顺读主线脉络"
    >
      <div className="wiki-roadmap-intro">
        <p className="wiki-roadmap-intro-copy">
          按零逆序因果依赖编排 <strong>40 篇顺读主线</strong>，分为 8
          幕；点击上方星轨或任意卡片即可定位因果邻域。
        </p>
        <div className="wiki-roadmap-intro-meta">
          <span className="wiki-roadmap-count">
            {trimmed
              ? `匹配 ${visibleCount} / ${PRIMARY_READING_STOP_IDS.length} 篇`
              : `共 ${PRIMARY_READING_STOP_IDS.length} 篇顺读主干`}
          </span>
          {trimmed && (
            <button type="button" className="wiki-roadmap-ghost-btn" onClick={onClearQuery}>
              清空筛选
            </button>
          )}
        </div>
      </div>

      {visibleCount === 0 ? (
        <p className="w-note" role="status">
          顺读 40 篇主线中没有匹配「{trimmed}」的文章，可切换到「星系全景」在全库中查找。
        </p>
      ) : (
        <div className="wiki-roadmap-chapters">
          {stageSections.map(({ stage, items, readInStage, totalInStage }) => {
            const pct = totalInStage > 0 ? Math.round((readInStage / totalInStage) * 100) : 0;
            return (
              <section
                key={stage.id}
                className="wiki-roadmap-chapter"
                data-testid={`roadmap-stage-${stage.id}`}
              >
                <header className="wiki-roadmap-chapter-head">
                  <div className="wiki-roadmap-chapter-title-wrap">
                    <span
                      className="wiki-roadmap-chapter-dot"
                      style={{ background: stage.colorVar }}
                      aria-hidden="true"
                    />
                    <div className="wiki-roadmap-chapter-text">
                      <h2 className="wiki-roadmap-chapter-title">{stage.title}</h2>
                      <p className="wiki-roadmap-chapter-sub">{stage.subtitle}</p>
                    </div>
                  </div>
                  <div
                    className="wiki-roadmap-chapter-meter"
                    title={`${stage.title} 阅读进度 ${readInStage}/${totalInStage}`}
                  >
                    <span className="wiki-roadmap-chapter-ratio">
                      {readInStage} / {totalInStage} 已读
                    </span>
                    <span className="wiki-roadmap-meter-track" aria-hidden="true">
                      <span
                        className="wiki-roadmap-meter-fill"
                        style={{ width: `${pct}%`, background: stage.colorVar }}
                      />
                    </span>
                  </div>
                </header>

                <div className="wiki-roadmap-grid">
                  {items.map(({ id, orderNum, entry }) => {
                    const isRead = canonicalReadIds.has(id);
                    const isNext = id === recommendedId;
                    return (
                      <article
                        key={id}
                        className={`wiki-roadmap-card${isRead ? " is-read" : ""}${isNext ? " is-next" : ""}`}
                        data-testid={`roadmap-node-${id}`}
                        title={pageDisplayTitle(entry)}
                      >
                        <div className="wiki-roadmap-card-top">
                          <span className="wiki-roadmap-card-index">{String(orderNum).padStart(2, "0")}</span>
                          <button
                            type="button"
                            className={`wiki-roadmap-status${isRead ? " is-read" : isNext ? " is-next" : ""}`}
                            onClick={() => onToggleRead(id)}
                            title={isRead ? "点击标为未读" : "点击标为已读"}
                          >
                            {isRead ? "✓ 已读" : isNext ? "▶ 下一篇" : "待读"}
                          </button>
                        </div>
                        <h3 className="wiki-roadmap-card-title">{cleanShortName(entry)}</h3>
                        <p className="wiki-roadmap-card-summary">{entry.summary}</p>
                        <footer className="wiki-roadmap-card-foot">
                          <button
                            type="button"
                            className="wiki-roadmap-ghost-btn"
                            data-testid={`roadmap-inspect-${id}`}
                            onClick={() => onInspectInFlow(id)}
                          >
                            <Network size={12} aria-hidden="true" />
                            <span>星图定位</span>
                          </button>
                          <Link className="wiki-roadmap-read-link" to={`/wiki/${id}`}>
                            <span>阅读全文</span>
                            <ArrowRight size={12} aria-hidden="true" />
                          </Link>
                        </footer>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}

type ParamCategoryId = "all" | "hub" | "compile" | "kv" | "legacy";

function matchesParamCategory(entry: RegistryEntry, cat: ParamCategoryId): boolean {
  if (cat === "all") return true;
  if (cat === "hub") return PARAM_HUB_IDS.has(entry.id);
  const text = `${entry.id} ${entry.title} ${entry.summary}`;
  if (cat === "compile") return /acl-graph|npugraph|compilation|super_kernel|fuse|graph/i.test(text);
  if (cat === "kv") return /kv|cache|memory|hccl|offload|pcp|dcp|sfa|buffer/i.test(text);
  return /旧版|已移除|历史回退|v0\.23\.0|曾用于/.test(text);
}

function ParamBlastRadiusView({
  pages,
  pagesById,
  focusPage,
  causal,
  nodeQuery,
  onSelectFocus,
  onInspectInFlow,
  onClearQuery,
  detailPaneRef,
}: {
  pages: readonly RegistryEntry[];
  pagesById: ReadonlyMap<string, RegistryEntry>;
  focusPage: RegistryEntry | undefined;
  causal: EnrichedCausalNeighborhood;
  nodeQuery: string;
  canonicalReadIds: ReadonlySet<string>;
  onSelectFocus: (id: string) => void;
  onInspectInFlow: (id: string) => void;
  onClearQuery: () => void;
  detailPaneRef?: ((el: HTMLElement | null) => void) | undefined;
}) {
  const [category, setCategory] = useState<ParamCategoryId>("all");

  const allParamPages = useMemo(
    () => pages.filter((p) => isParamBlastRadiusPage(p) && matchesSearchQuery(p, nodeQuery)),
    [pages, nodeQuery],
  );

  const categoryCounts = useMemo(
    () => ({
      all: allParamPages.length,
      hub: allParamPages.filter((p) => matchesParamCategory(p, "hub")).length,
      compile: allParamPages.filter((p) => matchesParamCategory(p, "compile")).length,
      kv: allParamPages.filter((p) => matchesParamCategory(p, "kv")).length,
      legacy: allParamPages.filter((p) => matchesParamCategory(p, "legacy")).length,
    }),
    [allParamPages],
  );

  const paramItems = useMemo(() => {
    const filtered = allParamPages.filter((p) => matchesParamCategory(p, category));
    const hubs = filtered.filter((p) => PARAM_HUB_IDS.has(p.id));
    const leaves = filtered.filter((p) => !PARAM_HUB_IDS.has(p.id));
    return { hubs, leaves, total: filtered.length };
  }, [allParamPages, category]);

  const activeMeta = focusPage ? deriveParamQuickMeta(focusPage) : undefined;

  const astrolabeData = useMemo(() => {
    const toItem = (item: CausalNeighborItem) => {
      const target = pagesById.get(item.id);
      return {
        id: item.id,
        label: target ? cleanShortName(target) : item.id,
        note: item.note,
        kind: item.kind,
      };
    };
    const prioritizeList = (xs: readonly CausalNeighborItem[]) => {
      const primary = xs.filter((x) => !isSecondaryReferenceEntry(pagesById.get(x.id)));
      const secondary = xs.filter((x) => isSecondaryReferenceEntry(pagesById.get(x.id)));
      return [...primary, ...secondary].map(toItem);
    };
    return {
      foundations: prioritizeList(causal.foundations),
      dependents: prioritizeList(causal.dependents),
      siblings: causal.siblings.map(toItem),
    };
  }, [causal.foundations, causal.dependents, causal.siblings, pagesById]);

  const linkedMechanismRows = useMemo(() => {
    const rows: Array<{
      readonly id: string;
      readonly label: string;
      readonly role: "up" | "down";
      readonly roleLabel: string;
      readonly note: string;
    }> = [];
    const seen = new Set<string>();
    for (const item of astrolabeData.foundations) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      rows.push({ id: item.id, label: item.label, role: "up", roleLabel: "前置机制", note: item.note });
    }
    for (const item of astrolabeData.dependents) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      rows.push({ id: item.id, label: item.label, role: "down", roleLabel: "牵动下游", note: item.note });
    }
    return rows.slice(0, 10);
  }, [astrolabeData.foundations, astrolabeData.dependents]);

  const categoryTabs: ReadonlyArray<{
    readonly id: ParamCategoryId;
    readonly label: string;
    readonly count: number;
  }> = [
    { id: "all", label: "全部", count: categoryCounts.all },
    { id: "hub", label: "核心枢纽", count: categoryCounts.hub },
    { id: "compile", label: "图编译与算子", count: categoryCounts.compile },
    { id: "kv", label: "KV 与显存", count: categoryCounts.kv },
    { id: "legacy", label: "历史迁移", count: categoryCounts.legacy },
  ];

  return (
    <section className="wiki-param-explorer" data-testid="wiki-param-explorer" aria-label="调参影响半径速查">
      {/* Left Sticky Parameter Directory */}
      <aside className="wiki-param-directory" aria-label="参数目录索引">
        <div className="wiki-param-dir-head">
          <div className="wiki-param-dir-title-row">
            <h2 className="wiki-param-dir-title">启动参数与开关</h2>
            <span className="wiki-param-dir-count">{paramItems.total}</span>
            {nodeQuery.trim() && (
              <button type="button" className="wiki-roadmap-ghost-btn" onClick={onClearQuery}>
                清空
              </button>
            )}
          </div>
          <fieldset className="wiki-param-cat-pills" aria-label="参数类别筛选">
            {categoryTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`wiki-param-cat-pill${category === tab.id ? " is-active" : ""}`}
                data-testid={`param-cat-${tab.id}`}
                aria-pressed={category === tab.id}
                onClick={() => setCategory(tab.id)}
              >
                <span>{tab.label}</span>
                <span className="wiki-param-cat-num">{tab.count}</span>
              </button>
            ))}
          </fieldset>
        </div>

        <div className="wiki-param-dir-scroll">
          {paramItems.total === 0 ? (
            <p className="w-note" style={{ padding: "12px 6px" }}>
              未找到匹配的参数项，请切换类别或清除搜索词。
            </p>
          ) : (
            <>
              {paramItems.hubs.length > 0 && (
                <div className="wiki-param-group">
                  <div className="wiki-param-group-label">核心调参枢纽（优先排查）</div>
                  <ul className="wiki-param-list">
                    {paramItems.hubs.map((entry) => {
                      const selected = entry.id === focusPage?.id;
                      const meta = deriveParamQuickMeta(entry);
                      return (
                        <li key={entry.id}>
                          <button
                            type="button"
                            className={`wiki-param-item-btn${selected ? " is-active" : ""}`}
                            data-testid={`graph-node-${entry.id}`}
                            aria-pressed={selected}
                            title={pageDisplayTitle(entry)}
                            onClick={() => onSelectFocus(entry.id)}
                          >
                            <code className="wiki-param-item-flag">{meta.flag}</code>
                            <span className="wiki-param-item-tag">{meta.tag}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {paramItems.leaves.length > 0 && (
                <div className="wiki-param-group">
                  <div className="wiki-param-group-label">细粒度 CLI / additional_config 参数</div>
                  <ul className="wiki-param-list">
                    {paramItems.leaves.map((entry) => {
                      const selected = entry.id === focusPage?.id;
                      const meta = deriveParamQuickMeta(entry);
                      return (
                        <li key={entry.id}>
                          <button
                            type="button"
                            className={`wiki-param-item-btn${selected ? " is-active" : ""}`}
                            data-testid={`graph-node-${entry.id}`}
                            aria-pressed={selected}
                            title={pageDisplayTitle(entry)}
                            onClick={() => onSelectFocus(entry.id)}
                          >
                            <code className="wiki-param-item-flag">{meta.flag}</code>
                            <span className="wiki-param-item-tag">{meta.tag}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      </aside>

      {/* Right Parameter Blast-Radius Dossier */}
      {focusPage && activeMeta ? (
        <div ref={detailPaneRef} className="wiki-param-dossier" data-testid={`focus-node-${focusPage.id}`}>
          <header className="wiki-param-dossier-head">
            <div className="wiki-param-dossier-ident">
              <code className="wiki-param-dossier-flag">{activeMeta.flag}</code>
              {pageDisplayTitle(focusPage) !== activeMeta.flag && (
                <span className="wiki-param-dossier-subtitle">{pageDisplayTitle(focusPage)}</span>
              )}
            </div>
            <div className="wiki-param-dossier-badges">
              <span className="wiki-param-badge">{activeMeta.tag}</span>
              {PRIMARY_READING_STOP_SET.has(focusPage.id) && (
                <span className="wiki-param-badge is-core" data-testid="focus-spine40-badge">
                  顺读 40
                </span>
              )}
            </div>
          </header>

          {/* Top Half: Dedicated Radial Ego-Centric Parameter Blast-Radius Astrolabe */}
          <ParamBlastRadiusAstrolabe
            focusId={focusPage.id}
            flag={activeMeta.flag}
            tag={activeMeta.tag}
            foundations={astrolabeData.foundations}
            dependents={astrolabeData.dependents}
            siblings={astrolabeData.siblings}
            onInspectNode={onInspectInFlow}
          />

          {/* Bottom Half: Unified 联动机制影响表 (1-row-per-mechanism) */}
          <div className="wiki-param-section">
            <div className="wiki-param-section-head">
              <h3>联动机制影响表</h3>
              <span className="wiki-param-section-hint">点击机制名称可在星系全景中定位其 1-hop 因果邻域</span>
            </div>
            {linkedMechanismRows.length > 0 ? (
              <ul className="wiki-param-impact-table">
                {linkedMechanismRows.map((row) => (
                  <li key={row.id} className="wiki-param-impact-row">
                    <button
                      type="button"
                      className={`wiki-param-mech-link is-${row.role}`}
                      data-testid={`causal-focus-${row.id}`}
                      title={`在星图中定位 ${row.label}`}
                      onClick={() => onInspectInFlow(row.id)}
                    >
                      <span>{row.label}</span>
                    </button>
                    <span className={`wiki-param-dir-tag is-${row.role}`}>{row.roleLabel}</span>
                    <span className="wiki-param-impact-note">{row.note}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="w-note">{focusPage.summary}</p>
            )}
          </div>

          {/* Refined Pitfall & Conflict Banner */}
          <div className="wiki-param-trap-box" data-testid="causal-sub-siblings">
            <div className="wiki-param-trap-text">{activeMeta.trap}</div>
            {causal.siblings.length > 0 && (
              <div className="wiki-param-conflict-list">
                {causal.siblings.map((item) => {
                  const target = pagesById.get(item.id);
                  const label = target ? cleanShortName(target) : item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="wiki-param-conflict-btn"
                      data-relation-kind={item.kind}
                      onClick={() => onInspectInFlow(item.id)}
                    >
                      <strong>{item.kind === "conflicts-with" ? "互斥" : "替代"}</strong>
                      <span>
                        {label}：{item.note}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <footer className="wiki-param-dossier-foot">
            <div className="wiki-param-foot-left">
              <button
                type="button"
                className="wiki-roadmap-ghost-btn"
                onClick={() => onInspectInFlow(focusPage.id)}
              >
                <Network size={13} aria-hidden="true" />
                <span>星图全景定位</span>
              </button>
              <Link className="wiki-roadmap-read-link" to={`/wiki/${focusPage.id}`}>
                <span>阅读源码全文</span>
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>
            <a
              className="constellation-specimen-cta"
              href={appendFromPageToExperienceRoute(activeMeta.toolHref, focusPage.id)}
            >
              <Wrench size={13} aria-hidden="true" />
              <span>{activeMeta.toolLabel}</span>
            </a>
          </footer>
        </div>
      ) : (
        <section
          className="constellation-param-astrolabe is-empty"
          data-testid="wiki-constellation-stage"
          aria-label="参数影响星盘（无匹配项）"
        >
          <p className="w-note">当前快照中未包含可分析的参数节点。</p>
        </section>
      )}
    </section>
  );
}

export interface WikiCausalGraphPanelProps {
  readonly pages: readonly RegistryEntry[];
  readonly toc: readonly TocPart<RegistryEntry>[];
  readonly skipped?: ReadonlySet<string> | undefined;
  readonly graphReady: boolean;
  readonly graphError?: string | undefined;
  readonly edges: readonly WikiGraphEdge[];
  readonly requestedFocusId?: string | undefined;
  readonly filter: GraphFilterMode;
  readonly nodeQuery: string;
  readonly roamTrail?: readonly string[] | undefined;
  readonly rawReadIds: Iterable<string>;
  readonly onChangeFilter: (next: GraphFilterMode) => void;
  readonly onChangeNodeQuery: (next: string) => void;
  readonly onSelectFocus: (id: string, scrollStage?: boolean) => void;
  readonly onClearFocus?: (() => void) | undefined;
  readonly onInspectInFlow?: ((id: string) => void) | undefined;
  readonly onToggleRead: (id: string) => void;
  readonly onRetryGraph?: (() => void) | undefined;
  readonly onFlowStageEl?: ((el: HTMLElement | null) => void) | undefined;
  readonly onParamDetailEl?: ((el: HTMLElement | null) => void) | undefined;
}

export function WikiCausalGraphPanel({
  pages,
  toc,
  skipped,
  graphReady,
  graphError,
  edges,
  requestedFocusId,
  filter,
  nodeQuery,
  rawReadIds,
  onChangeFilter,
  onChangeNodeQuery,
  onSelectFocus,
  onClearFocus,
  onInspectInFlow,
  onToggleRead,
  onRetryGraph,
  onParamDetailEl,
}: WikiCausalGraphPanelProps) {
  const cameraRef = useRef<ConstellationCameraHandle | null>(null);
  const [activeSectorId, setActiveSectorId] = useState<ConstellationSectorId | null>(null);
  const [hoveredChipId, setHoveredChipId] = useState<string | null>(null);
  const [pinnedFocus, setPinnedFocus] = useState(() => Boolean(requestedFocusId?.trim()));
  const [specimenOpen, setSpecimenOpen] = useState(true);
  const [searchFocused, setSearchFocused] = useState(false);
  const [showReferenceArchive, setShowReferenceArchive] = useState(false);

  useEffect(() => {
    const hasExplicit = Boolean(requestedFocusId?.trim());
    setPinnedFocus(hasExplicit);
    if (hasExplicit) setSpecimenOpen(true);
  }, [requestedFocusId]);

  const pagesById = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);
  const spineProgress = useMemo(
    () => computeSpine40Progress(rawReadIds, pages, skipped),
    [rawReadIds, pages, skipped],
  );
  const { focusId, missingRequestedId } = useMemo(
    () => resolveGraphFocus({ requestedFocusId, filter, pages, toc, skipped }),
    [requestedFocusId, filter, pages, toc, skipped],
  );
  const focusPage = focusId ? pagesById.get(focusId) : undefined;
  const referenceArchiveCount = useMemo(
    () => pages.filter((p) => isReferenceArchiveEntry(p)).length,
    [pages],
  );
  const focusedIsReference = Boolean(pinnedFocus && focusPage && isReferenceArchiveEntry(focusPage));
  const effectiveShowReferenceArchive =
    showReferenceArchive || focusedIsReference || activeSectorId === "pavilion-reference";
  const visibleTab1PageCount = effectiveShowReferenceArchive
    ? pages.length
    : pages.length - referenceArchiveCount;

  const layout = useMemo(
    () =>
      graphReady || edges.length > 0
        ? buildConstellationLayout(pages, toc, edges, PARAM_HUB_IDS, {
            precomputed: precomputedConstellationCoords,
          })
        : null,
    [pages, toc, edges, graphReady],
  );

  const sectorCountById = useMemo(
    () => new Map((layout?.sectors ?? []).map((s) => [s.spec.id, s.count])),
    [layout],
  );
  const focusSectorLabel = focusId ? layout?.nodesById.get(focusId)?.sectorLabel : undefined;

  const causal = useMemo(
    () =>
      focusId && graphReady
        ? buildCausalNeighborhood(focusId, edges)
        : { foundations: [], dependents: [], siblings: [] },
    [focusId, graphReady, edges],
  );
  const uniqueEdgeCount = useMemo(() => countUniqueCausalEdges(edges), [edges]);
  const paramHubCount = useMemo(() => pages.filter((p) => isParamBlastRadiusPage(p)).length, [pages]);

  const searchHits = useMemo(() => {
    const q = nodeQuery.trim();
    if (!q || filter !== "all") return [];
    return pages
      .filter((p) => matchesSearchQuery(p, q))
      .sort((a, b) => Number(isSecondaryReferenceEntry(a)) - Number(isSecondaryReferenceEntry(b)))
      .slice(0, 10);
  }, [pages, nodeQuery, filter]);

  const spineMatchedIds = useMemo(() => {
    if (filter !== "spine-40" || !nodeQuery.trim()) return undefined;
    const out = new Set<string>();
    for (const id of PRIMARY_READING_STOP_IDS) {
      const entry = pagesById.get(id);
      if (entry && matchesSearchQuery(entry, nodeQuery)) out.add(id);
    }
    return out;
  }, [filter, nodeQuery, pagesById]);

  const spineLabelsById = useMemo(() => {
    const map = new Map<string, string>();
    for (const id of PRIMARY_READING_STOP_IDS) {
      const entry = pagesById.get(id);
      if (entry) map.set(id, cleanShortName(entry));
    }
    return map;
  }, [pagesById]);

  const recommendedSpineId = useMemo(
    () => PRIMARY_READING_STOP_IDS.find((id) => pagesById.has(id) && !spineProgress.canonicalReadIds.has(id)),
    [pagesById, spineProgress.canonicalReadIds],
  );

  const inspectInFlow = useCallback(
    (id: string) => {
      const target = pagesById.get(id);
      if (target && isReferenceArchiveEntry(target)) {
        setShowReferenceArchive(true);
      }
      setPinnedFocus(true);
      setSpecimenOpen(true);
      setActiveSectorId(null);
      if (onInspectInFlow) {
        onInspectInFlow(id);
      } else {
        onChangeFilter("all");
        onSelectFocus(id, false);
      }
      requestAnimationFrame(() => cameraRef.current?.focusNode(id));
    },
    [pagesById, onInspectInFlow, onChangeFilter, onSelectFocus],
  );

  const handleSelectStar = useCallback(
    (id: string) => {
      const target = pagesById.get(id);
      if (target && isReferenceArchiveEntry(target)) {
        setShowReferenceArchive(true);
      }
      setPinnedFocus(true);
      setSpecimenOpen(true);
      setHoveredChipId(null);
      onSelectFocus(id, false);
    },
    [pagesById, onSelectFocus],
  );

  const handleClearStarFocus = useCallback(() => {
    setPinnedFocus(false);
    setHoveredChipId(null);
    onClearFocus?.();
  }, [onClearFocus]);

  const handleSelectNeighbor = useCallback(
    (id: string) => {
      const target = pagesById.get(id);
      if (target && isReferenceArchiveEntry(target)) {
        setShowReferenceArchive(true);
      }
      setPinnedFocus(true);
      setSpecimenOpen(true);
      setHoveredChipId(null);
      onSelectFocus(id, false);
      cameraRef.current?.focusNode(id);
    },
    [pagesById, onSelectFocus],
  );

  const handleToggleSector = useCallback((sectorId: ConstellationSectorId) => {
    setActiveSectorId((prev) => {
      const next = prev === sectorId ? null : sectorId;
      if (next === "pavilion-reference") {
        setShowReferenceArchive(true);
      }
      cameraRef.current?.focusNebula(next);
      return next;
    });
  }, []);

  const searchPlaceholder =
    filter === "spine-40"
      ? "筛选顺读 40 篇词条…"
      : filter === "params"
        ? "搜索参数名或开关…"
        : "定位星标或概念…";

  return (
    <div
      className="constellation-observatory"
      data-constellation-immersive="true"
      data-testid="wiki-causal-graph-view"
      data-active-mode={filter}
    >
      {/* Unified Floating 44px Frosted-Glass Observatory Command Bar */}
      <header className="constellation-topbar">
        <div className="constellation-topbar-left">
          <Link className="constellation-back-link" to="/?section=toc">
            <ArrowLeft size={13} aria-hidden="true" />
            <span>目录总览</span>
          </Link>
          <span className="constellation-title-sep" aria-hidden="true" />
          <h1 className="constellation-heading">知识导览星图</h1>
          <span className="constellation-stats-badge" data-testid="spine40-progress">
            {filter === "all" && visibleTab1PageCount < pages.length
              ? `${visibleTab1PageCount}/${pages.length} 篇`
              : `${pages.length} 篇`}
            {graphReady ? ` · ${uniqueEdgeCount.toLocaleString()} 因果边` : ""} ·{" "}
            <strong>
              顺读 {spineProgress.completed}/{spineProgress.total}
            </strong>
          </span>
        </div>

        <fieldset
          className="constellation-mode-switch"
          data-testid="wiki-graph-filters"
          aria-label="视图模式切换"
        >
          <button
            type="button"
            className={`constellation-mode-btn${filter === "all" ? " is-active" : ""}`}
            data-testid="graph-filter-all"
            aria-pressed={filter === "all"}
            onClick={() => onChangeFilter("all")}
          >
            星系全景
          </button>
          <button
            type="button"
            className={`constellation-mode-btn${filter === "spine-40" ? " is-active" : ""}`}
            data-testid="graph-filter-spine40"
            aria-pressed={filter === "spine-40"}
            onClick={() => onChangeFilter("spine-40")}
          >
            顺读主线 40
          </button>
          <button
            type="button"
            className={`constellation-mode-btn${filter === "params" ? " is-active" : ""}`}
            data-testid="graph-filter-params"
            aria-pressed={filter === "params"}
            onClick={() => onChangeFilter("params")}
          >
            <Zap size={12} aria-hidden="true" />
            <span>调参影响半径 ({paramHubCount})</span>
          </button>
        </fieldset>

        <div className="constellation-topbar-right">
          <div className="constellation-search-wrap">
            <label className="constellation-search-box">
              <Search size={14} className="constellation-search-icon" aria-hidden="true" />
              <input
                type="text"
                aria-label="筛选星图节点"
                placeholder={searchPlaceholder}
                value={nodeQuery}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => window.setTimeout(() => setSearchFocused(false), 160)}
                onChange={(e) => onChangeNodeQuery(e.target.value)}
              />
              {nodeQuery && (
                <button
                  type="button"
                  className="constellation-search-clear"
                  aria-label="清空筛选词"
                  onClick={() => onChangeNodeQuery("")}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              )}
            </label>
            {filter === "all" && searchFocused && nodeQuery.trim().length > 0 && (
              <div className="constellation-search-dropdown" role="listbox" aria-label="匹配星标">
                {searchHits.length > 0 ? (
                  searchHits.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      className={`constellation-search-hit${entry.id === focusId ? " is-active" : ""}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setActiveSectorId(null);
                        handleSelectNeighbor(entry.id);
                        setSearchFocused(false);
                      }}
                    >
                      <span>{cleanShortName(entry)}</span>
                      <span className="constellation-search-hit-meta">
                        {PRIMARY_READING_STOP_SET.has(entry.id) ? "顺读 40" : entry.type}
                      </span>
                    </button>
                  ))
                ) : (
                  <div className="w-note" style={{ padding: "6px 8px" }}>
                    未匹配「{nodeQuery.trim()}」
                  </div>
                )}
              </div>
            )}
          </div>

          {filter === "all" && referenceArchiveCount > 0 && (
            <button
              type="button"
              className={`constellation-nebula-chip${effectiveShowReferenceArchive ? " is-active" : ""}`}
              data-testid="toggle-reference-nodes"
              aria-pressed={effectiveShowReferenceArchive}
              title={
                effectiveShowReferenceArchive
                  ? `隐藏 ${referenceArchiveCount} 个细粒度参数与来源档案星点，仅显示核心与机制主星`
                  : `显示全部 ${referenceArchiveCount} 个细粒度参数与来源档案星点`
              }
              style={{
                height: "28px",
                border: "1px solid var(--cosmos-border)",
                background: effectiveShowReferenceArchive ? undefined : "var(--cosmos-sunken)",
              }}
              onClick={() => {
                if (effectiveShowReferenceArchive) {
                  setShowReferenceArchive(false);
                  if (activeSectorId === "pavilion-reference") {
                    setActiveSectorId(null);
                    cameraRef.current?.focusNebula(null);
                  }
                  if (focusedIsReference) {
                    handleClearStarFocus();
                  }
                } else {
                  setShowReferenceArchive(true);
                }
              }}
            >
              {effectiveShowReferenceArchive ? (
                <Eye size={13} aria-hidden="true" />
              ) : (
                <EyeOff size={13} aria-hidden="true" />
              )}
              <span>参数与来源档案 ({referenceArchiveCount})</span>
            </button>
          )}

          {filter === "all" && (
            <fieldset className="constellation-zoom-group" aria-label="星图缩放控制">
              <button
                type="button"
                className="constellation-icon-btn"
                aria-label="放大星图"
                title="放大星图"
                onClick={() => cameraRef.current?.zoomIn()}
              >
                <Plus size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="constellation-icon-btn"
                aria-label="缩小星图"
                title="缩小星图"
                onClick={() => cameraRef.current?.zoomOut()}
              >
                <Minus size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="constellation-icon-btn"
                aria-label="重置星图视角"
                title="重置视角与星标位移"
                onClick={() => {
                  handleClearStarFocus();
                  cameraRef.current?.resetView();
                }}
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>重置</span>
              </button>
            </fieldset>
          )}
        </div>
      </header>

      {missingRequestedId && (
        <p className="constellation-status-banner" role="status">
          未找到节点「{missingRequestedId}」，已自动聚焦核心枢纽星标。
        </p>
      )}

      {filter === "all" ? (
        <div className="constellation-canvas-host">
          <CausalConstellationStage
            pages={pages}
            toc={toc}
            edges={edges}
            precomputedLayout={layout}
            graphReady={graphReady}
            filter="all"
            nodeQuery={nodeQuery}
            focusId={pinnedFocus ? focusId : undefined}
            activeSectorId={activeSectorId}
            externalHoverId={hoveredChipId}
            showReferenceNodes={effectiveShowReferenceArchive}
            immersive
            paramHubIds={PARAM_HUB_IDS}
            canonicalReadIds={spineProgress.canonicalReadIds}
            onSelectFocus={handleSelectStar}
            onClearFocus={handleClearStarFocus}
            onSelectSector={setActiveSectorId}
            cameraRef={cameraRef}
          />

          {/* Bottom-Left 6-Nebula Interactive Filter & Edge Legend Bar */}
          <nav
            className="constellation-nebula-bar"
            data-testid="constellation-nebula-bar"
            aria-label="星云分区筛选与连线图例"
          >
            <fieldset className="constellation-nebula-chips" aria-label="六大星云分区">
              {CONSTELLATION_SECTORS.map((spec) => {
                const active = activeSectorId === spec.id;
                const count = sectorCountById.get(spec.id) ?? 0;
                const isFoldedRef = spec.id === "pavilion-reference" && !effectiveShowReferenceArchive;
                return (
                  <button
                    key={spec.id}
                    type="button"
                    className={`constellation-nebula-chip${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    title={
                      isFoldedRef
                        ? `展开并聚焦${spec.shortLabel}（${count} 篇）`
                        : `聚焦${spec.shortLabel}（${count} 篇）`
                    }
                    style={isFoldedRef ? { opacity: 0.62 } : undefined}
                    onClick={() => handleToggleSector(spec.id)}
                  >
                    <span
                      className="constellation-nebula-dot"
                      style={{ background: spec.colorVar }}
                      aria-hidden="true"
                    />
                    <span>{spec.chipLabel}</span>
                    <span className="constellation-nebula-count">{count}</span>
                  </button>
                );
              })}
            </fieldset>
            <span className="constellation-legend-sep" aria-hidden="true" />
            <div className="constellation-edge-legend" data-testid="constellation-edge-legend">
              <span className="constellation-edge-legend-item is-up">
                <svg width="20" height="10" viewBox="0 0 20 10" aria-hidden="true">
                  <line x1="1" y1="5" x2="14.5" y2="5" stroke="var(--cosmos-up)" strokeWidth="1.7" />
                  <path d="M12.5 2 L18.5 5 L12.5 8 Z" fill="var(--cosmos-up)" />
                </svg>
                <span>先读地基 → 当前</span>
              </span>
              <span className="constellation-edge-legend-item is-down">
                <svg width="20" height="10" viewBox="0 0 20 10" aria-hidden="true">
                  <line x1="1" y1="5" x2="14.5" y2="5" stroke="var(--cosmos-down)" strokeWidth="1.7" />
                  <path d="M12.5 2 L18.5 5 L12.5 8 Z" fill="var(--cosmos-down)" />
                </svg>
                <span>当前 → 牵动下游</span>
              </span>
              <span className="constellation-edge-legend-item is-conflict">
                <svg width="20" height="10" viewBox="0 0 20 10" aria-hidden="true">
                  <line
                    x1="1"
                    y1="5"
                    x2="19"
                    y2="5"
                    stroke="var(--cosmos-conflict)"
                    strokeWidth="1.8"
                    strokeDasharray="4 2.5"
                  />
                </svg>
                <span>互斥 / 替代</span>
              </span>
              <span className="constellation-edge-legend-item is-trajectory">
                <svg width="20" height="10" viewBox="0 0 20 10" aria-hidden="true">
                  <line
                    x1="1"
                    y1="5"
                    x2="19"
                    y2="5"
                    stroke="var(--cosmos-trajectory)"
                    strokeWidth="1.7"
                    strokeDasharray="3.5 3"
                  />
                </svg>
                <span>顺读 40 篇主线星轨</span>
              </span>
            </div>
          </nav>

          {/* Floating Bottom-Right Dark-Velvet Glass Specimen Card (pinned) or Compact Galaxy Guide (panoramic) */}
          {pinnedFocus && focusPage && specimenOpen ? (
            <FloatingSpecimenCard
              focusPage={focusPage}
              sectorLabel={focusSectorLabel}
              causal={causal}
              pagesById={pagesById}
              canonicalReadIds={spineProgress.canonicalReadIds}
              onSelectNeighbor={handleSelectNeighbor}
              onHoverNeighbor={setHoveredChipId}
              onCenterNode={(id) => cameraRef.current?.focusNode(id)}
              onToggleRead={onToggleRead}
              onClose={handleClearStarFocus}
            />
          ) : (
            <GalaxyPanoramicGuideCard
              visiblePageCount={visibleTab1PageCount}
              pageCount={pages.length}
              edgeCount={uniqueEdgeCount}
              pagesById={pagesById}
              onPickHub={handleSelectNeighbor}
            />
          )}
        </div>
      ) : filter === "spine-40" ? (
        <>
          <Spine40OrbitalStage
            stages={SPINE_40_STAGES}
            labelsById={spineLabelsById}
            canonicalReadIds={spineProgress.canonicalReadIds}
            recommendedId={recommendedSpineId}
            activeId={pinnedFocus ? focusId : undefined}
            matchedIds={spineMatchedIds}
            onSelectNode={inspectInFlow}
          />
          <div className="constellation-mode-deck is-spine40">
            <Spine40RoadmapView
              pagesById={pagesById}
              nodeQuery={nodeQuery}
              canonicalReadIds={spineProgress.canonicalReadIds}
              onToggleRead={onToggleRead}
              onInspectInFlow={inspectInFlow}
              onClearQuery={() => onChangeNodeQuery("")}
            />
          </div>
        </>
      ) : (
        <div className="constellation-mode-deck is-params">
          <div data-testid="wiki-causal-stage">
            {!graphReady && !graphError && (
              <p className="w-card is-surface w-note" role="status">
                正在载入当前版本的参数关联图谱…
              </p>
            )}
            {graphError && (
              <div className="w-card is-surface w-bar wiki-graph-error" role="alert">
                <span>{graphError}</span>
                {onRetryGraph && (
                  <button type="button" className="w-btn is-danger" onClick={onRetryGraph}>
                    重试载入图谱
                  </button>
                )}
              </div>
            )}
            {graphReady && (
              <ParamBlastRadiusView
                pages={pages}
                pagesById={pagesById}
                focusPage={focusPage}
                causal={causal}
                nodeQuery={nodeQuery}
                canonicalReadIds={spineProgress.canonicalReadIds}
                onSelectFocus={(id) => onSelectFocus(id, true)}
                onInspectInFlow={inspectInFlow}
                onClearQuery={() => onChangeNodeQuery("")}
                detailPaneRef={onParamDetailEl}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function parseUrlGraphMode(params: URLSearchParams): GraphFilterMode | null {
  const raw = params.get("mode")?.trim();
  if (raw === "spine-40" || raw === "all" || raw === "params") return raw;
  return null;
}

/**
 * Resolves active observatory mode from URL params.
 * Default when entering `?view=graph` without explicit `?mode=` is `"all"` (星系全景).
 */
export function resolveUrlGraphMode(
  params: URLSearchParams,
  _initialFocusParam?: string | undefined,
): GraphFilterMode {
  const explicitMode = parseUrlGraphMode(params);
  return explicitMode ?? "all";
}

export function WikiCausalGraphView({ initialFocusParam }: { initialFocusParam?: string | undefined }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { pages, revision, liveSyncEpoch, mode, skipped } = useSyncExternalStore(
    subscribeReader,
    getReaderState,
    getReaderState,
  );
  const graph = useSyncExternalStore(subscribeReader, getWikiGraph, getWikiGraph);
  const rawReadIds = useReadingProgress();

  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const urlFocus = searchParams.get("focus") ?? initialFocusParam;

  const [filter, setFilter] = useState<GraphFilterMode>(() =>
    resolveUrlGraphMode(searchParams, initialFocusParam),
  );
  const [nodeQuery, setNodeQuery] = useState("");
  const [graphError, setGraphError] = useState("");
  const [retryTick, setRetryTick] = useState(0);
  const paramDetailElRef = useRef<HTMLElement | null>(null);
  const [scrollNonce, setScrollNonce] = useState(0);
  const filterRef = useRef<GraphFilterMode>(filter);
  filterRef.current = filter;
  const lastSelfSyncedSearchRef = useRef<string | null>(null);

  const toc = useMemo(() => buildToc(pages), [pages]);
  const aligned = useMemo(
    () =>
      resolveAlignedGraphEdges({
        revision,
        mode,
        pages,
        skipped,
        graph,
        fallbackRevision: mode === "local" ? buildRevision : undefined,
        pageRevisions: getLoadedPageRevisions(),
      }),
    [revision, mode, pages, skipped, graph],
  );

  // Sync URL mode/focus on external navigation and browser Back/Forward
  useEffect(() => {
    const cleanSearch = location.search.replace(/^\?/, "");
    if (lastSelfSyncedSearchRef.current !== null && cleanSearch === lastSelfSyncedSearchRef.current) {
      lastSelfSyncedSearchRef.current = null;
      return;
    }
    lastSelfSyncedSearchRef.current = null;
    const nextMode = resolveUrlGraphMode(searchParams, initialFocusParam);
    if (nextMode !== filterRef.current) {
      setFilter(nextMode);
    }
  }, [location.search, searchParams, initialFocusParam]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: liveSyncEpoch & retryTick trigger reload on live reconnect or user retry.
  useEffect(() => {
    setGraphError("");
    if (getWikiGraph()?.revision === revision) return;
    let active = true;
    void ensureWikiGraph().catch((err: Error) => {
      if (active) setGraphError(err.message || "知识图谱载入失败，请重试。");
    });
    return () => {
      active = false;
    };
  }, [revision, liveSyncEpoch, retryTick]);

  const effectiveFocus = useMemo(
    () => resolveGraphFocus({ requestedFocusId: urlFocus, filter, pages, toc, skipped }).focusId,
    [urlFocus, filter, pages, toc, skipped],
  );

  useEffect(() => {
    if (scrollNonce === 0) return;
    const rafId = requestAnimationFrame(() => {
      if (filterRef.current === "params") {
        paramDetailElRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [scrollNonce]);

  const navigateGraphParams = useCallback(
    (nextMode: GraphFilterMode, nextFocusId: string | undefined, scrollStage = false, replace = false) => {
      const nextParams = new URLSearchParams(location.search);
      nextParams.set("view", "graph");
      nextParams.set("mode", nextMode);
      if (nextFocusId) nextParams.set("focus", nextFocusId);
      else nextParams.delete("focus");
      const searchStr = nextParams.toString();
      lastSelfSyncedSearchRef.current = searchStr;
      navigate(
        { pathname: location.pathname, search: `?${searchStr}` },
        { replace, preventScrollReset: true },
      );
      if (scrollStage) {
        setScrollNonce((n) => n + 1);
      }
    },
    [location.pathname, location.search, navigate],
  );

  const updateUrlFocus = useCallback(
    (targetId: string, scrollStage = false) => {
      const canonical = resolveCanonicalPageId(pages, targetId, skipped) ?? targetId;
      navigateGraphParams(filterRef.current, canonical, scrollStage, false);
    },
    [pages, skipped, navigateGraphParams],
  );

  const clearUrlFocus = useCallback(() => {
    navigateGraphParams(filterRef.current, undefined, false, true);
  }, [navigateGraphParams]);

  const handleChangeFilter = useCallback(
    (nextFilter: GraphFilterMode) => {
      setFilter(nextFilter);
      if (nextFilter === "all") {
        // Switching back to 星系全景 opens in luminous Panoramic Overview unless a specific star is clicked
        navigateGraphParams("all", undefined, false, true);
        return;
      }
      if (nextFilter === "spine-40") {
        const explicit = urlFocus?.trim();
        const canonical = explicit ? resolveCanonicalPageId(pages, explicit, skipped) : undefined;
        const keepFocus = canonical && PRIMARY_READING_STOP_SET.has(canonical) ? canonical : undefined;
        navigateGraphParams("spine-40", keepFocus, false, true);
        return;
      }
      let nextFocus = effectiveFocus;
      if (nextFocus) {
        const currentEntry = pages.find((p) => p.id === nextFocus);
        if (currentEntry && !matchesGraphFilter(currentEntry, nextFilter)) {
          nextFocus = resolveGraphFocus({ filter: nextFilter, pages, toc, skipped }).focusId;
        }
      }
      navigateGraphParams(nextFilter, nextFocus, false, true);
    },
    [urlFocus, effectiveFocus, pages, toc, skipped, navigateGraphParams],
  );

  const handleInspectInFlow = useCallback(
    (targetId: string) => {
      const canonical = resolveCanonicalPageId(pages, targetId, skipped) ?? targetId;
      setFilter("all");
      navigateGraphParams("all", canonical, false, false);
    },
    [pages, skipped, navigateGraphParams],
  );

  const handleToggleRead = useCallback(
    (targetId: string) => {
      togglePageRead(targetId, pages, skipped);
    },
    [pages, skipped],
  );

  return (
    <WikiCausalGraphPanel
      pages={pages}
      toc={toc}
      skipped={skipped}
      graphReady={aligned.ready}
      graphError={graphError}
      edges={aligned.edges}
      requestedFocusId={urlFocus}
      filter={filter}
      nodeQuery={nodeQuery}
      rawReadIds={rawReadIds}
      onChangeFilter={handleChangeFilter}
      onChangeNodeQuery={setNodeQuery}
      onSelectFocus={updateUrlFocus}
      onClearFocus={clearUrlFocus}
      onInspectInFlow={handleInspectInFlow}
      onToggleRead={handleToggleRead}
      onRetryGraph={() => setRetryTick((n) => n + 1)}
      onParamDetailEl={(el) => {
        paramDetailElRef.current = el;
      }}
    />
  );
}
