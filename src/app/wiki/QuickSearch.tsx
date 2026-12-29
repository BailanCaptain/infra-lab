import { Search } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router";
import { FAULT_SIGNATURE_CATALOG, type FaultSignatureSpec } from "../../content/wiki/fault-signatures";
import {
  getBootstrapReaderMeta,
  resolveKnownWikiRouteId,
  subscribeBootstrapReaderMeta,
} from "../../content/wiki/reader-bootstrap";
import type { Hit, RetrieveOptions } from "../../content/wiki/retrieve";
import type { RegistryEntry } from "../../content/wiki/schema";
import {
  getSearchPagesMeta,
  preloadSearchTier0,
  retrieve,
  retrieveProgressive,
} from "../../content/wiki/search-session";
import type { TieredPageMeta } from "../../content/wiki/tiered-index";
import { applyTheme, getTheme, type ThemeMode, toggleTheme } from "../../design/theme";
import { QUICK_SEARCH_KNOB_CATALOG, type QuickSearchKnobEntry } from "../../sim/catalog/quickSearchCatalog";
import type { AscendFamily, AscendTargetVersion } from "../../sim/rules";
import { needsYamlAstRedaction, sanitizeDiagnosticTextFast } from "../../sim/shared/fastCredentialRedactor";
import {
  type ParamVersionCatalogEntryLike,
  type ParamVersionCatalogLookup,
  resolveParamRuleVersion,
} from "../../sim/shared/paramVersionResolver";
import { matchDeployPresetModelKey } from "../model/presetModelMatcher";
import { getQuickPresetHardwareHref, getQuickTpHardwareHref } from "../model/quickSearchDeployHrefs";
import { buildQuickDoctorSingleShareRoute } from "../tools/quickDoctorLink";
import { workbenchHandoffStore } from "../tools/workbenchHandoffStore";
import type { BackendAvailability } from "./api";
import { canSubmitLiveWikiChat, useOptionalWikiAssistant } from "./assistant-context";
import { inferFenceHardwareFamily } from "./inferHardwareFamily";
import {
  isQuickSearchShortcut,
  OPEN_QUICK_SEARCH_EVENT,
  type OpenQuickSearchDetail,
  requestOpenQuickSearch,
} from "./quickSearchEvents";
import "../../design/quick-search.css";

export {
  FAULT_SIGNATURE_CATALOG,
  type FaultSignatureSpec,
  isQuickSearchShortcut,
  OPEN_QUICK_SEARCH_EVENT,
  type OpenQuickSearchDetail,
  requestOpenQuickSearch,
};

const TYPE_LABEL: Record<string, string> = {
  concept: "概念",
  feature: "特性",
  param: "参数",
  source: "来源",
  pr: "PR",
  tool: "工具",
  "3d": "3D",
  cmd: "指令",
  knob: "KNOB",
  fault: "故障",
  ask: "知识问答",
};

export type QuickSearchScope = "all" | "articles" | "knobs" | "faults" | "actions";

export const QUICK_SEARCH_SCOPES: ReadonlyArray<{
  readonly id: QuickSearchScope;
  readonly label: string;
}> = [
  { id: "all", label: "全部" },
  { id: "articles", label: "知识篇章" },
  { id: "knobs", label: "昇腾参数" },
  { id: "faults", label: "故障签名" },
  { id: "actions", label: "工作台动作" },
];

export type QuickSearchStatus = "idle" | "loading" | "ready" | "error";

export type QuickSearchCommandAction =
  | {
      readonly kind: "theme";
      readonly mode: "toggle" | ThemeMode;
    }
  | {
      readonly kind: "ask";
      readonly prompt: string;
      readonly pendingRawQuery?: string | undefined;
      readonly targetPageId?: string | undefined;
      readonly targetRoute?: string | undefined;
    }
  | {
      readonly kind: "doctor-handoff";
      readonly commandText: string;
      readonly pendingRawCommand?: string | undefined;
      readonly hardwareFamily: AscendFamily;
      readonly version: AscendTargetVersion;
    };

export interface OmniboxIntentCard {
  readonly id: string;
  readonly kind: "doctor" | "fault";
  readonly badge: string;
  readonly title: string;
  readonly summary: string;
  readonly route: string;
  readonly commandAction?: QuickSearchCommandAction | undefined;
}

export interface QuickSearchItem {
  id: string;
  title: string;
  type: string;
  typeLabel: string;
  summary: string;
  evidence: string;
  how: Hit["how"];
  meta?: string | undefined;
  route?: string | undefined;
  commandAction?: QuickSearchCommandAction | undefined;
}

export interface QuickSearchState {
  open: boolean;
  query: string;
  scope?: QuickSearchScope | undefined;
  status: QuickSearchStatus;
  items: QuickSearchItem[];
  selectedIndex: number;
  error: string;
}

export interface QuickSearchKeyInput {
  key: string;
  shiftKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  preventDefault: () => void;
}

export const QUICK_SEARCH_DEBOUNCE_MS = 135;
export const TIER0_COALESCING_GRACE_MS = 50;

export interface ProgressiveTier0Snapshot {
  readonly hits: Hit[];
  readonly isComplete: boolean;
  readonly pagesMeta?: ReadonlyArray<TieredPageMeta> | undefined;
}

export interface QuickSearchDeps {
  search: (query: string, opts?: RetrieveOptions) => Promise<Hit[]>;
  /** 可选渐进流式检索入口；未提供时严格走单次 deps.search，0 ms 附加定时器。 */
  searchProgressive?:
    | ((
        query: string,
        opts: RetrieveOptions & { readonly onTier0: (snap: ProgressiveTier0Snapshot) => void },
      ) => Promise<Hit[]>)
    | undefined;
  /** 可选 Tier-0 索引按需预热钩子（仅在打开弹层或悬停按钮时触发，绝不后台连发 64 分片）。 */
  preloadTier0?: (() => void) | undefined;
  getPages: () => readonly Pick<RegistryEntry, "id" | "type">[];
  onNavigate: (id: string, meta?: { readonly query?: string; readonly locateInWorkshop?: boolean }) => void;
  onApplyTheme?: (mode: "toggle" | ThemeMode) => void;
  onAskAssistant?:
    | ((prompt: string, meta?: { readonly targetPageId?: string; readonly targetRoute?: string }) => void)
    | undefined;
  getBackendAvailable?: (() => BackendAvailability) | undefined;
  onRestoreFocus?: () => void;
  limit?: number;
  /** Optional input debounce delay (ms) for async wiki search queries; defaults to 0 for direct/test callers. */
  debounceMs?: number | undefined;
  /** Optional Tier-0 -> Tier-1 coalescing grace window (ms); defaults to TIER0_COALESCING_GRACE_MS (50). */
  tier0GraceMs?: number | undefined;
}

const CONVERSATIONAL_ASK_RE =
  /(?:[?？]|为什么|怎么|如何|报错|区别|原因|排查|\boom\b|原理是什么|能不能|会不会)/i;

/** Detect natural-language/interrogative queries that should promote Search-to-Ask to Row 0. */
export function isConversationalAskQuery(query: string): boolean {
  const trimmed = query.trim();
  if (trimmed.length < 6) return false;
  if (/^vllm\s+serve\s+\S/i.test(trimmed)) return false;
  return CONVERSATIONAL_ASK_RE.test(trimmed);
}

interface OfflineAskEvidenceTarget {
  readonly pageId?: string | undefined;
  readonly route: string;
  readonly title: string;
}

function resolveOfflineAskTarget(items: readonly QuickSearchItem[]): OfflineAskEvidenceTarget | undefined {
  for (const item of items) {
    if (item.type === "ask" || item.type === "cmd" || item.type === "tool" || item.type === "3d") continue;
    if (!item.route) {
      return { pageId: item.id, route: `/wiki/${item.id}`, title: item.title };
    }
    if (item.route.startsWith("/wiki/") && !item.route.includes("?view=graph")) {
      const pageId = item.route.slice("/wiki/".length).split(/[?#]/, 1)[0];
      if (pageId) {
        return { pageId, route: item.route, title: item.title };
      }
    }
  }
  return undefined;
}

type AstSanitizeFn = (raw: string) => { sanitized: string; redactionCount: number };

let loadedAstSanitize: AstSanitizeFn | null = null;
let astRedactorLoaderPromise: Promise<AstSanitizeFn | null> | null = null;
let astRedactorImporter: () => Promise<{ sanitizeDiagnosticText: AstSanitizeFn }> = () =>
  import("../../sim/shared/yamlAstRedactor");
const astRedactorListeners = new Set<() => void>();

function subscribeAstRedactorLoaded(listener: () => void): () => void {
  astRedactorListeners.add(listener);
  return () => {
    astRedactorListeners.delete(listener);
  };
}

/**
 * Asynchronously prewarm the full YAML 1.2 AST redactor (`import("yaml")`) when QuickSearch opens
 * or when a pasted query contains YAML document/mapping syntax.
 */
export function preloadYamlAstRedactor(): Promise<AstSanitizeFn | null> {
  if (loadedAstSanitize) return Promise.resolve(loadedAstSanitize);
  if (!astRedactorLoaderPromise) {
    astRedactorLoaderPromise = astRedactorImporter()
      .then((mod) => {
        loadedAstSanitize = mod.sanitizeDiagnosticText;
        for (const listener of astRedactorListeners) listener();
        return loadedAstSanitize;
      })
      .catch(() => {
        astRedactorLoaderPromise = null;
        return null;
      });
  }
  return astRedactorLoaderPromise;
}

/** Reset lazy YAML AST redactor cache & optional importer override (unit test helper). */
export function resetYamlAstRedactorForTest(
  customImporter?: () => Promise<{ sanitizeDiagnosticText: AstSanitizeFn }>,
): void {
  loadedAstSanitize = null;
  astRedactorLoaderPromise = null;
  astRedactorImporter = customImporter ?? (() => import("../../sim/shared/yamlAstRedactor"));
}

function sanitizeQuickSearchTextSync(raw: string): {
  readonly sanitized: string;
  readonly redactionCount: number;
  readonly pendingAst: boolean;
} {
  if (loadedAstSanitize) {
    return { ...loadedAstSanitize(raw), pendingAst: false };
  }
  if (needsYamlAstRedaction(raw)) {
    return { sanitized: "", redactionCount: 0, pendingAst: true };
  }
  return { ...sanitizeDiagnosticTextFast(raw), pendingAst: false };
}

function buildSearchToAskItem(
  query: string,
  backendAvailable?: BackendAvailability,
  offlineTarget?: OfflineAskEvidenceTarget,
): QuickSearchItem {
  const { sanitized: safeQuery, pendingAst } = sanitizeQuickSearchTextSync(query);
  if (pendingAst) {
    if (backendAvailable === "offline" && offlineTarget) {
      return {
        id: "action:ask-assistant",
        title: `✦ 静态离线模式 · 直达「${offlineTarget.title}」并查阅 AST 源码证据`,
        type: "ask",
        typeLabel: "源码证据",
        summary: "正在完成多行 / YAML 凭证安全脱敏…",
        evidence: "",
        how: "exact",
        meta: "↵",
        commandAction: {
          kind: "ask",
          prompt: "",
          pendingRawQuery: query,
          ...(offlineTarget.pageId ? { targetPageId: offlineTarget.pageId } : {}),
          targetRoute: offlineTarget.route,
        },
      };
    }
    return {
      id: "action:ask-assistant",
      title:
        backendAvailable === "service-down"
          ? "✦ 正在完成安全脱敏并准备暂存问题…"
          : "✦ 正在完成安全脱敏，准备向知识库问答深挖…",
      type: "ask",
      typeLabel: backendAvailable === "service-down" ? "服务待机" : "知识问答",
      summary: "检测到 YAML / 多行结构，等待完整 YAML AST 脱敏完成后展示并提交（绝不暴露原文凭证）",
      evidence: "",
      how: "exact",
      meta: "↵",
      commandAction: { kind: "ask", prompt: "", pendingRawQuery: query },
    };
  }
  if (backendAvailable === "offline" && offlineTarget) {
    return {
      id: "action:ask-assistant",
      title: `✦ 静态离线模式 · 直达「${offlineTarget.title}」并查阅 AST 源码证据`,
      type: "ask",
      typeLabel: "源码证据",
      summary: "纯静态离线构建无在线问答服务；跳转至最匹配篇章并展开右侧 AST 源码证据抽屉",
      evidence: "",
      how: "exact",
      meta: "↵",
      commandAction: {
        kind: "ask",
        prompt: safeQuery,
        ...(offlineTarget.pageId ? { targetPageId: offlineTarget.pageId } : {}),
        targetRoute: offlineTarget.route,
      },
    };
  }
  if (backendAvailable === "service-down") {
    return {
      id: "action:ask-assistant",
      title: `✦ 本地问答服务未启动 · 打开连接指引或暂存问题：「${safeQuery}」`,
      type: "ask",
      typeLabel: "服务待机",
      summary: "打开问答抽屉查看 pnpm dev:all 连接指引（保留既有草稿），或切换查阅 AST 源码证据",
      evidence: "",
      how: "exact",
      meta: "↵",
      commandAction: { kind: "ask", prompt: safeQuery },
    };
  }
  return {
    id: "action:ask-assistant",
    title: `✦ 直接向知识库问答深挖：「${safeQuery}」`,
    type: "ask",
    typeLabel: "知识问答",
    summary: "综合当前篇章、AST 源码行号与真机账本生成机制分析",
    evidence: "",
    how: "exact",
    meta: "↵",
    commandAction: { kind: "ask", prompt: safeQuery },
  };
}

const MODAL_TABBABLE_SELECTOR =
  'input:not([disabled]), button:not([disabled]):not([tabindex="-1"]), [href], [tabindex]:not([tabindex="-1"])';

export function getModalTabbableElements(container: ParentNode | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(MODAL_TABBABLE_SELECTOR));
}

export function nextModalFocusIndex(count: number, activeIndex: number, shiftKey: boolean): number {
  if (count <= 0) return -1;
  if (activeIndex < 0 || activeIndex >= count) {
    return shiftKey ? count - 1 : 0;
  }
  return shiftKey ? (activeIndex - 1 + count) % count : (activeIndex + 1) % count;
}

export interface ModalDialogKeyInput {
  key: string;
  shiftKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  focusableCount: number;
  activeFocusIndex: number;
  preventDefault: () => void;
  focusAt: (index: number) => void;
  onClose: () => void;
}

export function handleModalDialogKeyDown(event: ModalDialogKeyInput): boolean {
  if (event.isComposing || event.keyCode === 229) return false;
  if (event.key === "Escape") {
    event.preventDefault();
    event.onClose();
    return true;
  }
  if (event.key === "Tab") {
    const nextIdx = nextModalFocusIndex(
      event.focusableCount,
      event.activeFocusIndex,
      Boolean(event.shiftKey),
    );
    if (nextIdx >= 0) {
      event.preventDefault();
      event.focusAt(nextIdx);
      return true;
    }
    return false;
  }
  return false;
}

function makeActionItem(
  id: string,
  kind: "tool" | "3d" | "concept" | "feature",
  title: string,
  summary: string,
  route: string,
): QuickSearchItem {
  const typeLabel = kind === "3d" ? "3D" : kind === "tool" ? "工具" : (TYPE_LABEL[kind] ?? "篇章");
  return {
    id,
    title,
    type: kind,
    typeLabel,
    summary,
    evidence: "",
    how: "exact",
    route,
  };
}

function stripHashPrefix(href: string | null): string | null {
  if (!href) return null;
  return href.startsWith("#") ? href.slice(1) : href;
}

interface OmniboxCommandSpec {
  readonly id: string;
  readonly keywords: readonly string[];
  readonly title: string;
  readonly summary: string;
  readonly route?: string | undefined;
  readonly commandAction?: QuickSearchCommandAction | undefined;
}

const OMNIBOX_COMMANDS: readonly OmniboxCommandSpec[] = [
  {
    id: "cmd:theme-toggle",
    keywords: ["theme", "toggle", "主题", "昼夜", "dark", "light", "浅色", "深色"],
    title: "> theme — 切换浅色 / 深色主题",
    summary: "一键在浅色日间与深色夜间主题之间切换并记住当前偏好",
    commandAction: { kind: "theme", mode: "toggle" },
  },
  {
    id: "cmd:theme-basalt",
    keywords: ["basalt", "obsidian", "theme basalt", "dark", "night", "玄武岩", "深色", "夜间", "暗色"],
    title: "> basalt — 切换至深色模式（暖玄武岩夜间主题）",
    summary: "启用低眩光暖玄武岩深色夜间界面",
    commandAction: { kind: "theme", mode: "basalt" },
  },
  {
    id: "cmd:theme-porcelain",
    keywords: ["porcelain", "alabaster", "theme porcelain", "light", "day", "暖宣纸", "浅色", "日间"],
    title: "> porcelain — 切换至浅色模式（暖宣纸日间主题）",
    summary: "启用柔和暖宣纸浅色日间界面",
    commandAction: { kind: "theme", mode: "porcelain" },
  },
  {
    id: "cmd:tools",
    keywords: [
      "tools",
      "workbench",
      "工作台",
      "工具",
      "模型部署",
      "昇腾",
      "导入模型",
      "ModelSlim",
      "performance",
      "性能",
      "doctor",
      "体检",
      "calc",
      "显存",
      "容量规划",
      "QPS",
      "TTFT",
      "TPOT",
    ],
    title: "> tools — 推理工作台",
    summary: "统一进入物理部署算账、vllm serve 启动参数校验与运行性能仿真",
    route: "/tools",
  },
];

export function isOmniboxCommandQuery(rawQuery: string): boolean {
  const trimmed = rawQuery.trim();
  return trimmed.startsWith(">") || trimmed.startsWith("＞");
}

export function matchQuickSearchCommands(rawQuery: string): QuickSearchItem[] {
  if (!isOmniboxCommandQuery(rawQuery)) return [];
  const body = rawQuery.trim().slice(1).trim().toLowerCase();
  const matched = !body
    ? OMNIBOX_COMMANDS
    : OMNIBOX_COMMANDS.map((spec, idx) => {
        const hay = `${spec.title} ${spec.summary} ${spec.keywords.join(" ")}`.toLowerCase();
        const tokens = body.split(/\s+/);
        if (!tokens.every((tok) => hay.includes(tok))) return null;
        let rank = 3;
        if (spec.keywords.some((k) => k.toLowerCase() === body)) rank = 0;
        else if (spec.keywords.some((k) => k.toLowerCase().startsWith(body))) rank = 1;
        else if (spec.keywords.some((k) => k.toLowerCase().includes(body))) rank = 2;
        return { spec, rank, idx };
      })
        .filter((x): x is { spec: OmniboxCommandSpec; rank: number; idx: number } => x !== null)
        .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
        .map((x) => x.spec);
  const activeTheme = getTheme();
  return matched.map((spec) => {
    const isCurrentTheme =
      spec.commandAction?.kind === "theme" && spec.commandAction.mode !== "toggle"
        ? spec.commandAction.mode === activeTheme
        : false;
    return {
      id: spec.id,
      title: spec.title,
      type: "cmd",
      typeLabel: TYPE_LABEL.cmd ?? "指令",
      summary: isCurrentTheme ? `${spec.summary}（当前已启用）` : spec.summary,
      evidence: "",
      how: "exact",
      route: spec.route,
      commandAction: spec.commandAction,
    };
  });
}

const QUICK_SEARCH_PARAM_VERSION_CATALOG: ParamVersionCatalogLookup = (() => {
  const byWikiParamId = new Map<string, ParamVersionCatalogEntryLike>();
  const byAdditionalPath = new Map<string, ParamVersionCatalogEntryLike>();
  const supportedInV034Leaves = new Set<string>();
  const mainOnlyLeaves = new Set<string>();

  for (const entry of QUICK_SEARCH_KNOB_CATALOG) {
    const adapter: ParamVersionCatalogEntryLike = {
      additionalConfigPath: entry.additionalConfigPath,
      statusByVersion: {
        "v0.34.0": entry.statusV034,
        main: entry.statusMain,
      },
    };
    if (entry.wikiParamPageId) {
      byWikiParamId.set(entry.wikiParamPageId, adapter);
    }
    if (entry.additionalConfigPath) {
      byAdditionalPath.set(entry.additionalConfigPath, adapter);
      const leaf = entry.additionalConfigPath.split(".").at(-1);
      if (leaf) {
        if (entry.statusV034 === "supported") {
          supportedInV034Leaves.add(leaf);
        } else if (entry.statusMain === "supported") {
          mainOnlyLeaves.add(leaf);
        }
      }
    }
  }

  const mainOnlyAdditionalSubkeys = new Set<string>();
  for (const leaf of mainOnlyLeaves) {
    if (!supportedInV034Leaves.has(leaf)) {
      mainOnlyAdditionalSubkeys.add(leaf);
    }
  }

  return {
    getUnifiedParamByWikiParamId: (id) => byWikiParamId.get(id) ?? null,
    getUnifiedParamByAdditionalConfigPath: (path) => byAdditionalPath.get(path) ?? null,
    mainOnlyAdditionalSubkeys,
  };
})();

const MAIN_ONLY_CLI_OR_ENV_TOKENS: readonly string[] = QUICK_SEARCH_KNOB_CATALOG.flatMap((entry) => {
  if (entry.statusV034 === "supported" || entry.statusMain !== "supported") return [];
  return [entry.cliFlag, ...(entry.cliAliases ?? []), entry.envVar].filter((v): v is string => Boolean(v));
});

/**
 * Normalize `--additional-config` vs `--additional-config.<path>` CLI precedence identically to
 * `src/sim/doctor/cliParser.ts:4324-4395,4511`:
 * 1. Any unquoted dotted `--additional-config.<path>[+]` replaces all `--additional-config <json>` flags.
 * 2. When no dotted flag is present and multiple `--additional-config <json>` flags appear, the last one wins.
 */
function extractEffectiveCommandForVersion(commandText: string): string {
  const tokens: Array<{ readonly raw: string; readonly start: number; readonly end: number }> = [];
  let i = 0;
  while (i < commandText.length) {
    while (i < commandText.length && /[\s\\]/.test(commandText[i]!)) i++;
    if (i >= commandText.length) break;
    if (commandText[i] === ";" || commandText[i] === "|" || commandText[i] === "&") {
      tokens.push({ raw: commandText[i]!, start: i, end: i + 1 });
      i++;
      continue;
    }
    const start = i;
    let quote: string | null = null;
    while (i < commandText.length) {
      const ch = commandText[i]!;
      if (quote) {
        if (ch === "\\" && quote === '"' && i + 1 < commandText.length) {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i++;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        i++;
        continue;
      }
      if (ch === "\\" && i + 1 < commandText.length && /\r?\n/.test(commandText[i + 1]!)) {
        break;
      }
      if (/[\s;|&]/.test(ch)) break;
      i++;
    }
    tokens.push({ raw: commandText.slice(start, i), start, end: i });
  }

  const dottedSegments: string[] = [];
  const regularSpans: Array<{ readonly start: number; readonly end: number; readonly text: string }> = [];

  for (let t = 0; t < tokens.length; t++) {
    const tok = tokens[t]!;
    if (tok.raw.startsWith("'") || tok.raw.startsWith('"')) continue;
    const dottedMatch = /^--additional[-_]config\.([a-zA-Z_][a-zA-Z0-9_.]*?)(\+)?(?:=(.*))?$/s.exec(tok.raw);
    if (dottedMatch) {
      const cleanPath = dottedMatch[1]!;
      if (dottedMatch[3] !== undefined) {
        dottedSegments.push(`--additional-config.${cleanPath}=${dottedMatch[3]}`);
      } else {
        const nextTok = tokens[t + 1];
        const hasVal =
          nextTok &&
          nextTok.raw !== ";" &&
          nextTok.raw !== "|" &&
          nextTok.raw !== "&" &&
          !nextTok.raw.startsWith("--");
        if (hasVal) {
          dottedSegments.push(`--additional-config.${cleanPath} ${nextTok.raw}`);
          t++;
        } else {
          dottedSegments.push(`--additional-config.${cleanPath}`);
        }
      }
      continue;
    }
    const regMatch = /^--additional[-_]config(?:=(.*))?$/s.exec(tok.raw);
    if (regMatch) {
      if (regMatch[1] !== undefined) {
        regularSpans.push({ start: tok.start, end: tok.end, text: tok.raw });
      } else {
        const nextTok = tokens[t + 1];
        if (nextTok && nextTok.raw !== ";" && nextTok.raw !== "|" && nextTok.raw !== "&") {
          regularSpans.push({
            start: tok.start,
            end: nextTok.end,
            text: commandText.slice(tok.start, nextTok.end),
          });
          t++;
        } else {
          regularSpans.push({ start: tok.start, end: tok.end, text: tok.raw });
        }
      }
    }
  }

  if (dottedSegments.length > 0) {
    // Strip all overridden `--additional-config <json>` spans and append normalized dotted flags
    let stripped = "";
    let cursor = 0;
    for (const span of regularSpans) {
      stripped += commandText.slice(cursor, span.start);
      cursor = span.end;
    }
    stripped += commandText.slice(cursor);
    return `${stripped} ${dottedSegments.join(" ")}`.trim();
  }

  if (regularSpans.length > 1) {
    // Keep only the last `--additional-config <json>` span
    let stripped = "";
    let cursor = 0;
    for (let s = 0; s < regularSpans.length - 1; s++) {
      const span = regularSpans[s]!;
      stripped += commandText.slice(cursor, span.start);
      cursor = span.end;
    }
    stripped += commandText.slice(cursor);
    return stripped.trim();
  }

  return commandText;
}

export function resolveQuickSearchCommandVersion(commandText: string): AscendTargetVersion {
  const effectiveCommand = extractEffectiveCommandForVersion(commandText);
  const resolved = resolveParamRuleVersion({
    commandText: effectiveCommand,
    catalog: QUICK_SEARCH_PARAM_VERSION_CATALOG,
  });
  if (resolved.version === "main" || resolved.hasVersionConflict) {
    return resolved.version;
  }
  if (
    MAIN_ONLY_CLI_OR_ENV_TOKENS.length > 0 &&
    !/(?:^|["'.\s])kv_trace\b/.test(effectiveCommand) &&
    MAIN_ONLY_CLI_OR_ENV_TOKENS.some((tok) => {
      const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(?:^|[\\s;|&])${escaped}(?:$|[=\\s;|&])`).test(effectiveCommand);
    })
  ) {
    return "main";
  }
  return resolved.version;
}

export function detectOmniboxIntent(rawQuery: string): OmniboxIntentCard | null {
  const q = rawQuery.trim();
  if (!q || isOmniboxCommandQuery(q)) return null;

  const hasHardErrorSignal =
    /\b(?:ei0002|ei0006|ei0004|ei0009|ej0001|507015|507034|507035|161002|107030)\b|traceback\s*\(most recent call last\)|\btraceback\b|runtimeerror|outofmemoryerror|notify\s+wait\s+execute\s+timeout|getting\s+socket\s+times\s+out|capture_mode_not_support/i.test(
      q,
    );
  const hasHcclSignal = /(?:^|[^a-z0-9])hccl(?:$|[^a-z0-9_]|_)/i.test(q);
  const hasCliSignal =
    /\bvllm\s+serve\b|(?:--)?tensor[-_]parallel[-_]size\b|^(?:-tp|--tp)(?:\s|=|:|$)|--gpu-memory-utilization\b|--max-model-len\b|--max-num-batched-tokens\b|--enable-expert-parallel\b|--additional[-_]config(?:\b|\.)/i.test(
      q,
    );

  if (hasHardErrorSignal || (!hasCliSignal && hasHcclSignal)) {
    const isHcclOnly = !hasHardErrorSignal && hasHcclSignal;
    return {
      id: "intent:fault-guide",
      kind: "fault",
      badge: "报错特征识别",
      title: "打开推理排障总纲 →",
      summary: isHcclOnly
        ? "命中昇腾集合通信特征，对照排障总纲与首错 Rank 分诊判据定位根因"
        : "命中昇腾报错特征，进入推理排障总纲剥离连坐超时并定位首错 Rank",
      route: "/wiki/inference-troubleshooting",
    };
  }

  if (hasCliSignal) {
    const isBareKeyword = /^vllm\s+serve$/i.test(q);
    const { sanitized, pendingAst } = sanitizeQuickSearchTextSync(q);
    let doctorRoute = "/tools?stage=deploy";
    let commandAction: QuickSearchCommandAction | undefined;
    if (!isBareKeyword && pendingAst) {
      commandAction = {
        kind: "doctor-handoff",
        commandText: "",
        pendingRawCommand: q,
        hardwareFamily: inferFenceHardwareFamily(q),
        version: resolveQuickSearchCommandVersion(q),
      };
    } else if (!isBareKeyword) {
      const cmdForDoctor = /\bvllm\s+serve\b/i.test(sanitized)
        ? sanitized
        : `vllm serve Qwen/Qwen3-32B ${sanitized.startsWith("-") ? sanitized : `--${sanitized}`}`;
      const hardwareFamily = inferFenceHardwareFamily(cmdForDoctor);
      const version = resolveQuickSearchCommandVersion(cmdForDoctor);
      const shareRes = buildQuickDoctorSingleShareRoute(
        {
          hardwareFamily,
          version,
          modelHint: "auto",
          commandText: cmdForDoctor,
        },
        undefined,
        undefined,
        loadedAstSanitize ?? undefined,
      );
      if (shareRes.ok) {
        doctorRoute = `/tools?${shareRes.params.toString()}`;
      } else {
        commandAction = {
          kind: "doctor-handoff",
          commandText: cmdForDoctor,
          hardwareFamily,
          version,
        };
      }
    }
    return {
      id: "intent:doctor",
      kind: "doctor",
      badge: "启动参数识别",
      title: "带入推理工作台体检 →",
      summary: "自动脱敏密钥与 IP，在推理工作台静态检查 TP/PP/EP 冲突、静默失效参数与推荐处方",
      route: doctorRoute,
      ...(commandAction ? { commandAction } : {}),
    };
  }

  return null;
}

type BuildDeployHrefFn = typeof import("../model/hardwareDeployOverlay").buildHardwareDeployHrefFromCommand;

let cachedBuildDeployHref: BuildDeployHrefFn | null = null;
let deployHrefLoaderPromise: Promise<BuildDeployHrefFn | null> | null = null;

function ensureBuildDeployHref(): Promise<BuildDeployHrefFn | null> {
  if (cachedBuildDeployHref) return Promise.resolve(cachedBuildDeployHref);
  if (!deployHrefLoaderPromise) {
    deployHrefLoaderPromise = import("../model/hardwareDeployOverlay")
      .then((mod) => {
        cachedBuildDeployHref = mod.buildHardwareDeployHrefFromCommand;
        return cachedBuildDeployHref;
      })
      .catch(() => {
        deployHrefLoaderPromise = null;
        return null;
      });
  }
  return deployHrefLoaderPromise;
}

function buildServeCmd3dActionItem(sanitized: string, buildFn: BuildDeployHrefFn): QuickSearchItem | null {
  const version = resolveQuickSearchCommandVersion(sanitized);
  const hwHref = stripHashPrefix(buildFn(sanitized, { hardwareFamily: "A2", version }));
  if (!hwHref) return null;
  return makeActionItem(
    "action:hw3d-cmd",
    "3d",
    "在 3D 整机中透视此命令分片（Atlas A2 64G 参考）",
    "按命令中的模型与 TP/PP/DP/EP 展开单卡权重、KV 池与通信角色",
    hwHref,
  );
}

/**
 * 针对明确的报错特征码、核心 CLI 参数或预设模型名生成最多 2 条具名直达项（`工具` / `3D`）。
 * 仅作为列表候选项供用户按 Enter 或点击跳转，绝不自动重定向。
 */
export function matchQuickSearchActionItems(rawQuery: string): QuickSearchItem[] {
  const q = rawQuery.trim();
  if (!q) return [];
  const actions: QuickSearchItem[] = [];

  // 1. vllm serve 命令或关键字（严格先经 sanitizeDiagnosticText 脱敏，绝不将密钥/Token/IP 编入 URL）
  if (/\bvllm\s+serve\b/i.test(q)) {
    const isBareKeyword = /^vllm\s+serve$/i.test(q);
    if (isBareKeyword) {
      actions.push(
        makeActionItem(
          "action:doctor-vllm-serve",
          "tool",
          "打开推理工作台：检查 vllm serve 启动参数与耦合陷阱",
          "粘贴完整启动命令即可校验 TP/PP/EP 整除、量化精度与版本兼容",
          "/tools?stage=deploy",
        ),
      );
    } else {
      const { sanitized, pendingAst } = sanitizeQuickSearchTextSync(q);
      if (pendingAst) {
        actions.push({
          ...makeActionItem(
            "action:doctor-check-cmd",
            "tool",
            "带入推理工作台：体检这条 vllm serve 命令",
            "检测到 YAML / 多行片段，完成完整 YAML AST 安全脱敏后带入工作台",
            "/tools?stage=deploy",
          ),
          commandAction: {
            kind: "doctor-handoff" as const,
            commandText: "",
            pendingRawCommand: q,
            hardwareFamily: inferFenceHardwareFamily(q),
            version: resolveQuickSearchCommandVersion(q),
          },
        });
        return actions.slice(0, 2);
      }
      const hardwareFamily = inferFenceHardwareFamily(sanitized);
      const version = resolveQuickSearchCommandVersion(sanitized);
      const shareRes = buildQuickDoctorSingleShareRoute(
        {
          hardwareFamily,
          version,
          modelHint: "auto",
          commandText: sanitized,
        },
        undefined,
        undefined,
        loadedAstSanitize ?? undefined,
      );
      const doctorRoute = shareRes.ok ? `/tools?${shareRes.params.toString()}` : "/tools?stage=deploy";
      actions.push({
        ...makeActionItem(
          "action:doctor-check-cmd",
          "tool",
          "带入推理工作台：体检这条 vllm serve 命令",
          "自动脱敏并带入当前命令，静态检查参数冲突、静默反量化与通信域隐患",
          doctorRoute,
        ),
        ...(!shareRes.ok
          ? {
              commandAction: {
                kind: "doctor-handoff" as const,
                commandText: sanitized,
                hardwareFamily,
                version,
              },
            }
          : {}),
      });
      if (cachedBuildDeployHref) {
        const hwItem = buildServeCmd3dActionItem(sanitized, cachedBuildDeployHref);
        if (hwItem) actions.push(hwItem);
      }
    }
    return actions.slice(0, 2);
  }

  const pushUniqueAction = (item: QuickSearchItem) => {
    if (actions.length >= 2) return;
    if (item.route && actions.some((existing) => existing.route === item.route)) return;
    actions.push(item);
  };

  // 2. 明确报错特征码优先于泛关键词（口径严格对齐正式知识库，同目标 URL 自动去重，跳往正式知识页使用知识页类型）
  if (/\b507015\b/i.test(q)) {
    pushUniqueAction(
      makeActionItem(
        "action:fault-507015",
        "concept",
        "推理排障总纲：定位 507015 AI Core 执行异常首错卡",
        "507015 为 AI Core 执行异常（区别于 207003）；剥离次生超时后查同 PID plog 的 CheckSmmuFault 与 fault kernel_name",
        "/wiki/inference-troubleshooting",
      ),
    );
  }
  if (/\bei0002\b|notify\s+wait\s+execute\s+timeout|hccl_e_wait_timeout/i.test(q)) {
    pushUniqueAction(
      makeActionItem(
        "action:fault-ei0002",
        "concept",
        "推理排障总纲：甄别 EI0002 执行期 Notify 等待超时与首错 Rank",
        "EI0002 为算子执行期等待对端通知超时，常由同组早退卡引发次生连坐；按统一时间戳合并多卡日志定位首错 Rank",
        "/wiki/inference-troubleshooting",
      ),
    );
  }
  if (/\bei0006\b|getting\s+socket\s+times\s+out|\[wait\]\[linkestablish\]/i.test(q)) {
    pushUniqueAction(
      makeActionItem(
        "action:fault-ei0006",
        "concept",
        "CANN HCCL 集合通信：排查 EI0006 建链期 Socket 等待超时",
        "EI0006 为建链握手阶段 Socket 超时（区别于执行期 EI0002）；先合并全组日志排除对端早退首错 Rank，再排查网卡、路由与端口",
        "/wiki/cann-hccl",
      ),
    );
  }
  if (/\b107030\b|capture_mode_not_support/i.test(q)) {
    pushUniqueAction(
      makeActionItem(
        "action:fault-107030",
        "feature",
        "ACLGraph 图模式：排查 107030 CAPTURE_MODE_NOT_SUPPORT",
        "107030 表示当前图捕获模式不支持该操作（非 HBM OOM）；先核实服务是否真中断，录图失败时用 --enforce-eager 对照排查",
        "/wiki/acl-graph",
      ),
    );
  }
  if (/\btraceback\b/i.test(q)) {
    pushUniqueAction(
      makeActionItem(
        "action:fault-traceback",
        "concept",
        "推理排障总纲：定位 Python Traceback 与昇腾算子栈帧",
        "按启动与前向阶段定界最后正常点，核对原始报错栈与最小取证命令",
        "/wiki/inference-troubleshooting",
      ),
    );
  }
  if (/(?:^|[^a-z0-9])hccl(?:$|[^a-z0-9_]|_)/i.test(q)) {
    pushUniqueAction(
      makeActionItem(
        "action:fault-hccl",
        "concept",
        "推理排障总纲：区分 HCCL 执行期 EI0002 / 建链期 EI0006 超时与慢卡掉队",
        "按时间戳排除早退首错 Rank，再区分负载掉队与真实链路/通信域缓冲瓶颈",
        "/wiki/inference-troubleshooting",
      ),
    );
    pushUniqueAction(
      makeActionItem(
        "action:hw3d-hccl",
        "3d",
        "3D 硬件探索：查看昇腾机内 HCCS / 灵衢互联结构",
        "对照 Atlas 800T A2 / 800I A3 物理模组与集合通信分组",
        "/hardware?vendor=ascend&model=atlas-800t-a2&level=2",
      ),
    );
  }
  if (/(?:^|[^a-z0-9])oom(?:$|[^a-z0-9])|out\s+of\s+memory|outofmemoryerror/i.test(q)) {
    pushUniqueAction(
      makeActionItem(
        "action:fault-oom",
        "concept",
        "推理排障总纲：拆解权重期 / KV 期 / 录图期 NPU OOM",
        "区分冷启动权重溢出与 1−u 图捕获余量耗尽，对照最小收敛参数",
        "/wiki/inference-troubleshooting",
      ),
    );
    pushUniqueAction(
      makeActionItem(
        "action:calc-oom",
        "tool",
        "推理工作台：核算权重、KV 池与 1−u 余量防 OOM",
        "调整 TP 档位、量化精度与 gpu_memory_utilization 观察显存水位",
        "/tools",
      ),
    );
  }
  if (/\b(?:aclgraph|npugraph(?:_ex)?|capture_model)\b/i.test(q)) {
    pushUniqueAction(
      makeActionItem(
        "action:fault-aclgraph",
        "feature",
        "ACLGraph 图模式：排查图捕获冲突与余量溢出",
        "定位 capture_model 阶段显存穿透或 FA3 + FULL_DECODE_ONLY 互斥报错",
        "/wiki/acl-graph",
      ),
    );
  }
  if (actions.length > 0) return actions.slice(0, 2);

  // 3. 核心 CLI 参数（--gpu-memory-utilization / --tensor-parallel-size / --max-num-batched-tokens）
  if (/(?:--)?gpu[-_]memory[-_]utilization\b/i.test(q)) {
    return [
      makeActionItem(
        "action:calc-gmu",
        "tool",
        "推理工作台：试算 gpu_memory_utilization (u) 与 1−u 余量",
        "直观查看调高 u 扩增 KV 池与挤占 ACLGraph 图捕获余量的跷跷板边界",
        "/tools",
      ),
    ];
  }
  if (
    /(?:--)?tensor[-_]parallel[-_]size(?:\b|(?=[？?，,；;。！!]))|^(?:-tp|--tp)(?:$|\s|=|:|[？?，,；;。！!])/i.test(
      q,
    )
  ) {
    const isShortTpFlag = /^(?:-tp|--tp)(?:$|\s|=|:|[？?，,；;。！!])/i.test(q);
    const danglingBoundSep = /(?:(?:--)?tensor[-_]parallel[-_]size|^(?:-tp|--tp))\s*[=:]\s*$/i.test(q);
    const explicitArgMatch =
      /(?:(?:--)?tensor[-_]parallel[-_]size|^(?:-tp|--tp))(\s*=\s*|\s*:\s*|\s+)([^\s]+)/i.exec(q);
    const sep = explicitArgMatch?.[1] ?? "";
    const hasBoundSep = danglingBoundSep || /[=:]/.test(sep);
    const rawToken = explicitArgMatch?.[2] ?? "";
    const cleanedNumericMatch = /^(\d+)[?,;!？，；。！]*$/.exec(rawToken);
    const rawExplicitVal = cleanedNumericMatch ? cleanedNumericMatch[1]! : rawToken;
    const isNaturalQuestionSuffix =
      !isShortTpFlag &&
      !hasBoundSep &&
      /^(?:[?？]+$|(?:是|怎么|如何|什么|为什么|作用|含义|意思|默认(?!\d)))/.test(rawToken);
    const hasExplicitVal = hasBoundSep || (rawToken.length > 0 && !isNaturalQuestionSuffix);
    const parsedTp =
      hasExplicitVal && /^\d+$/.test(rawExplicitVal) ? Number.parseInt(rawExplicitVal, 10) : undefined;
    if (
      hasExplicitVal &&
      (parsedTp === undefined || !Number.isSafeInteger(parsedTp) || parsedTp < 1 || parsedTp > 64)
    ) {
      const { sanitized, pendingAst } = sanitizeQuickSearchTextSync(q);
      if (pendingAst) {
        return [
          {
            ...makeActionItem(
              "action:doctor-check-cmd",
              "tool",
              "带入推理工作台：诊断 TP 张量并行度参数越界或格式异常",
              "检测到 YAML / 多行片段，完成完整 YAML AST 安全脱敏后带入工作台",
              "/tools?stage=deploy",
            ),
            commandAction: {
              kind: "doctor-handoff" as const,
              commandText: "",
              pendingRawCommand: q,
              hardwareFamily: inferFenceHardwareFamily(q),
              version: resolveQuickSearchCommandVersion(q),
            },
          },
        ];
      }
      const cmdForDoctor = /\bvllm\s+serve\b/i.test(sanitized)
        ? sanitized
        : `vllm serve Qwen/Qwen3-32B ${sanitized.startsWith("-") ? sanitized : `--${sanitized}`}`;
      const hardwareFamily = inferFenceHardwareFamily(cmdForDoctor);
      const version = resolveQuickSearchCommandVersion(cmdForDoctor);
      const shareRes = buildQuickDoctorSingleShareRoute(
        {
          hardwareFamily,
          version,
          modelHint: "auto",
          commandText: cmdForDoctor,
        },
        undefined,
        undefined,
        loadedAstSanitize ?? undefined,
      );
      const doctorRoute = shareRes.ok ? `/tools?${shareRes.params.toString()}` : "/tools?stage=deploy";
      return [
        {
          ...makeActionItem(
            "action:doctor-check-cmd",
            "tool",
            "带入推理工作台：诊断 TP 张量并行度参数越界或格式异常",
            "显式指定的 TP 参数超出 1..64 合法整数范围，不在工作台或 3D 视图中静默改写为默认档位",
            doctorRoute,
          ),
          ...(!shareRes.ok
            ? {
                commandAction: {
                  kind: "doctor-handoff" as const,
                  commandText: cmdForDoctor,
                  hardwareFamily,
                  version,
                },
              }
            : {}),
        },
      ];
    }
    const tpSize = parsedTp ?? 4;
    const hwTitleHost = tpSize > 8 ? "Atlas A3 16-Die" : "Atlas 800T A2 整机";
    return [
      makeActionItem(
        "action:calc-tp",
        "tool",
        `推理工作台：对比 TP=${tpSize} 张量并行档位显存与吞吐`,
        "核算 QKV/MLP 列切行切、KV 头复制阈值与 HCCL All-Reduce 域开销",
        `/tools?tp=${tpSize}`,
      ),
      makeActionItem(
        "action:hw3d-tp",
        "3d",
        `3D 硬件透视：查看 TP=${tpSize} 多卡权重与 KV 头切分`,
        `在 ${hwTitleHost}上点选任一 Rank 查看单卡分片卡`,
        getQuickTpHardwareHref(tpSize),
      ),
    ];
  }
  if (/(?:--)?max[-_]num[-_]batched[-_]tokens\b/i.test(q)) {
    return [
      makeActionItem(
        "action:calc-batched-tokens",
        "tool",
        "推理工作台：调节 max_num_batched_tokens 试算激活峰值",
        "评估单步批 token 上限对 profile_run 激活峰值与 Prefill 算力利用率的影响",
        "/tools",
      ),
    ];
  }

  // 4. 预设模型名（与 hardwareDeployOverlay 共享严格边界匹配，拒绝 Distill / VL / V2 / V4 等混淆变体）
  const matchedPreset = matchDeployPresetModelKey(q, { allowShortMoeAlias: true });
  if (matchedPreset === "qwen3-30b-a3b") {
    return [
      makeActionItem(
        "action:calc-qwen3-30b-a3b",
        "tool",
        "推理工作台：加载 Qwen3-30B-A3B (MoE) 算显存与并发",
        "48 层 128 专家 Top-8 稀疏激活模型显存、EP 通信与推荐命令",
        "/tools?preset=qwen3-30b-a3b&tp=2&ep=1",
      ),
      makeActionItem(
        "action:model3d-qwen3-30b-a3b",
        "3d",
        "3D 模型探索：播放 Qwen3-30B-A3B 专家路由与加权合回",
        "在三维前向舞台直观对照稠密 FFN 与 128 选 8 MoE 计算流",
        "/model?model=qwen3-8b&variant=30b-a3b",
      ),
    ];
  }
  if (matchedPreset === "qwen3-32b") {
    const hw32 = getQuickPresetHardwareHref("qwen3-32b");
    return [
      makeActionItem(
        "action:calc-qwen3-32b",
        "tool",
        "推理工作台：加载 Qwen3-32B 核算双卡/四卡 TP 方案",
        "64 层稠密主力模型在 Atlas A2/310P 上的显存预算与并发容量",
        "/tools?preset=qwen3-32b&tp=2",
      ),
      makeActionItem(
        "action:hw3d-qwen3-32b",
        "3d",
        "3D 硬件透视：查看 Qwen3-32B 双卡 TP=2 权重与 KV 分片",
        "直观查看 64 层 GQA (64Q/8KV) 在两张 NPU 上的列切行切归属",
        hw32,
      ),
    ];
  }
  if (matchedPreset === "qwen3-8b") {
    return [
      makeActionItem(
        "action:calc-qwen3-8b",
        "tool",
        "推理工作台：加载 Qwen3-8B 试算单卡显存与最大并发",
        "36 层标准 GQA 主线模型显存瀑布、KV 块数与启动命令生成",
        "/tools?preset=qwen3-8b",
      ),
      makeActionItem(
        "action:model3d-qwen3-8b",
        "3d",
        "3D 模型探索：逐拍播放 Qwen3-8B 完整前向计算",
        "从词表嵌入、QKV 注意力、读写 KV Cache 到采样输出全流程透视",
        "/model?model=qwen3-8b&variant=8b",
      ),
    ];
  }
  if (matchedPreset === "qwen3-0.6b") {
    return [
      makeActionItem(
        "action:calc-qwen3-0.6b",
        "tool",
        "推理工作台：加载 Qwen3-0.6B 试算轻量单卡显存与吞吐",
        "28 层共享词表轻量模型在 Atlas A2 / 310P 上的并发容量推演",
        "/tools?preset=qwen3-0.6b",
      ),
      makeActionItem(
        "action:model3d-qwen3-0.6b",
        "3d",
        "3D 模型探索：对照 Qwen3 架构前向计算流",
        "逐拍查看词表嵌入、GQA 注意力与 SwiGLU FFN 数据流动",
        "/model?model=qwen3-8b&variant=8b",
      ),
    ];
  }
  if (matchedPreset === "deepseek-v3-mla") {
    const hwDs = getQuickPresetHardwareHref("deepseek-v3-mla");
    return [
      makeActionItem(
        "action:calc-deepseek-v3",
        "tool",
        "推理工作台：加载 DeepSeek-V3 MLA 样例核算低秩缓存与 EP",
        "对比 61 层 MLA 潜向量全卡驻留、256 路由专家 + 共享专家显存账本",
        "/tools?preset=deepseek-v3-mla&card=a3-die64g&precision=w8a8_dynamic&tp=8&pp=2&ep=1",
      ),
      makeActionItem(
        "action:hw3d-deepseek-v3",
        "3d",
        "3D 硬件透视：查看 DeepSeek-V3 在 Atlas A3 16-Die 切分",
        "点选任一 Die 查看 PP 余层分配（31+30 层）、MLA 潜向量与 EP 专家容量",
        hwDs,
      ),
    ];
  }

  return [];
}

const FEATURED_KNOB_NAMES: readonly string[] = [
  "--gpu-memory-utilization",
  "HCCL_BUFFSIZE",
  "weight_nz_mode",
  "enable_super_kernel",
  "enable_fused_mc2",
  "VLLM_ASCEND_ENABLE_NZ",
  "--kv-cache-dtype",
  "--compilation-config",
];

function formatCatalogKnobMeta(entry: QuickSearchKnobEntry): string {
  const def = entry.defaultV034 ?? entry.defaultMain;
  if (def !== null && def !== undefined) {
    const raw = String(def);
    return `default ${raw.length > 14 ? `${raw.slice(0, 12)}…` : raw}`;
  }
  if (entry.statusV034 === "absent" && entry.statusMain === "supported") {
    return "main only";
  }
  if (entry.statusV034 === "retired") {
    return "retired";
  }
  return "v0.34→main";
}

function catalogEntryToQuickSearchItem(entry: QuickSearchKnobEntry): QuickSearchItem {
  const displayTitle = entry.cliFlag ?? entry.envVar ?? entry.name;
  const route = `/wiki/${entry.wikiParamPageId ?? entry.wikiPageId}`;
  return {
    id: `knob:${entry.canonicalName}`,
    title: displayTitle,
    type: "knob",
    typeLabel: "KNOB",
    summary: entry.summaryZh,
    evidence: "",
    how: "exact",
    meta: formatCatalogKnobMeta(entry),
    route,
  };
}

function faultSpecToQuickSearchItem(spec: FaultSignatureSpec): QuickSearchItem {
  return {
    id: `fault:${spec.code.toLowerCase()}`,
    title: `${spec.code} · ${spec.title}`,
    type: "fault",
    typeLabel: spec.code,
    summary: spec.summary,
    evidence: "",
    how: "exact",
    meta: spec.role,
    route: spec.route,
  };
}

export function matchUnifiedCatalogKnobs(
  rawQuery: string,
  limit = 12,
  opts?: { readonly strictIdentifierOnly?: boolean },
): QuickSearchItem[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    const featured: QuickSearchItem[] = [];
    const seen = new Set<string>();
    for (const key of FEATURED_KNOB_NAMES) {
      const k = key.toLowerCase();
      const hit = QUICK_SEARCH_KNOB_CATALOG.find(
        (e) => e.name.toLowerCase() === k || e.cliFlag?.toLowerCase() === k || e.envVar?.toLowerCase() === k,
      );
      if (hit && !seen.has(hit.canonicalName)) {
        seen.add(hit.canonicalName);
        featured.push(catalogEntryToQuickSearchItem(hit));
      }
    }
    for (const entry of QUICK_SEARCH_KNOB_CATALOG) {
      if (featured.length >= limit) break;
      if (!seen.has(entry.canonicalName)) {
        seen.add(entry.canonicalName);
        featured.push(catalogEntryToQuickSearchItem(entry));
      }
    }
    return featured.slice(0, limit);
  }

  const normalizedQ = q.replace(/^--/, "").replace(/-/g, "_");
  const isStrict = opts?.strictIdentifierOnly === true;
  if (isStrict && (q.length < 4 || /\s/.test(q) || /[^\x20-\x7e]/.test(q))) {
    return [];
  }

  const scored: Array<{ entry: QuickSearchKnobEntry; rank: number; idx: number }> = [];
  for (let idx = 0; idx < QUICK_SEARCH_KNOB_CATALOG.length; idx++) {
    const entry = QUICK_SEARCH_KNOB_CATALOG[idx];
    if (!entry) continue;
    const keys = [
      entry.name,
      entry.cliFlag ?? "",
      entry.envVar ?? "",
      entry.additionalConfigPath ?? "",
      ...(entry.cliAliases ?? []),
    ]
      .filter(Boolean)
      .map((s) => s.toLowerCase());
    const normKeys = keys.map((k) => k.replace(/^--/, "").replace(/-/g, "_"));

    let rank = 99;
    if (keys.some((k) => k === q) || normKeys.some((k) => k === normalizedQ)) {
      rank = 0;
    } else if (keys.some((k) => k.startsWith(q)) || normKeys.some((k) => k.startsWith(normalizedQ))) {
      rank = 1;
    } else if (
      !isStrict &&
      (keys.some((k) => k.includes(q)) || normKeys.some((k) => k.includes(normalizedQ)))
    ) {
      rank = 2;
    } else if (!isStrict && entry.summaryZh.toLowerCase().includes(q)) {
      rank = 3;
    }
    if (rank < 99) {
      scored.push({ entry, rank, idx });
    }
  }

  return scored
    .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
    .slice(0, limit)
    .map((s) => catalogEntryToQuickSearchItem(s.entry));
}

export function matchFaultSignatures(
  rawQuery: string,
  limit = 10,
  opts?: { readonly strictCodeOnly?: boolean },
): QuickSearchItem[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return FAULT_SIGNATURE_CATALOG.slice(0, limit).map(faultSpecToQuickSearchItem);
  }
  const isStrict = opts?.strictCodeOnly === true;
  const scored: Array<{ spec: FaultSignatureSpec; rank: number; idx: number }> = [];
  for (let idx = 0; idx < FAULT_SIGNATURE_CATALOG.length; idx++) {
    const spec = FAULT_SIGNATURE_CATALOG[idx];
    if (!spec) continue;
    const code = spec.code.toLowerCase();
    let rank = 99;
    if (code === q || new RegExp(`\\b${code.replace("-", "[-_]")}\\b`, "i").test(q)) {
      rank = 0;
    } else if (!isStrict && code.startsWith(q)) {
      rank = 1;
    } else if (
      !isStrict &&
      (spec.keywords.some((kw) => kw.includes(q) || q.includes(kw)) ||
        spec.title.toLowerCase().includes(q) ||
        spec.summary.toLowerCase().includes(q))
    ) {
      rank = 2;
    }
    if (rank < 99) scored.push({ spec, rank, idx });
  }
  return scored
    .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
    .slice(0, limit)
    .map((s) => faultSpecToQuickSearchItem(s.spec));
}

const CURATED_ARTICLE_ITEMS: readonly QuickSearchItem[] = [
  {
    id: "kv-cache-memory-profiling",
    title: "KV Cache 显存预算：冷启动第 7 步逐项扣算",
    type: "concept",
    typeLabel: "篇章",
    summary: "七级冷启动 HBM 瀑布、60.96 GiB 真机基数与可拖拽游标卡尺",
    evidence: "C",
    how: "exact",
    meta: "v0.34→main",
    route: "/wiki/kv-cache-memory-profiling",
  },
  {
    id: "acl-graph",
    title: "ACLGraph 静态图捕获与 1−u 余量生死线",
    type: "feature",
    typeLabel: "篇章",
    summary: "FULL Decode 录图 OOM 机理与 PIECEWISE 分段降级边界",
    evidence: "C",
    how: "exact",
    meta: "LAB",
    route: "/wiki/acl-graph",
  },
  {
    id: "one-request",
    title: "一条请求 R1：从分词到流式吐字的完整芯片旅程",
    type: "concept",
    typeLabel: "3D",
    summary: "三维动态演进 Prefill / KV Cache / Decode 与硬件流水线",
    evidence: "C",
    how: "exact",
    meta: "3D",
    route: "/wiki/one-request",
  },
  {
    id: "glm-5-3-flash",
    title: "GLM-5.3-Flash 架构解析：45 层 KDA / MLA 与 MoE",
    type: "concept",
    typeLabel: "3D",
    summary: "混合线性注意力 + 潜向量压缩 + 288 选 8 稀疏路由三维解构",
    evidence: "C",
    how: "exact",
    meta: "3D",
    route: "/wiki/glm-5-3-flash",
  },
  {
    id: "pd-disaggregation",
    title: "PD 分离架构与 Mooncake 跨池 KV 传输",
    type: "feature",
    typeLabel: "篇章",
    summary: "Prefill/Decode 双池配比、TP 整除约束与 HCCS/RoCE 传输开销",
    evidence: "C",
    how: "exact",
    meta: "3D",
    route: "/wiki/pd-disaggregation",
  },
];

function getScopeIdleItems(scope: QuickSearchScope): QuickSearchItem[] {
  if (scope === "articles") return [...CURATED_ARTICLE_ITEMS];
  if (scope === "knobs") return matchUnifiedCatalogKnobs("", 10);
  if (scope === "faults") return matchFaultSignatures("", 10);
  if (scope === "actions") {
    return [
      ...matchQuickSearchCommands(">"),
      makeActionItem(
        "action:studio-hardware",
        "3d",
        "3D 硬件探索：Atlas 800T A2 / 800I A3 整机与模组拆解",
        "交互式机柜抽出、节点拓扑、单卡权重与 KV 切分可视化",
        "/hardware",
      ),
      makeActionItem(
        "action:studio-model",
        "3d",
        "3D 模型探索：Qwen3 / GLM-5.3-Flash 前向张量流",
        "逐拍观察 Embedding、Attention、MoE 路由与采样计算流",
        "/model",
      ),
    ];
  }
  return [];
}

export function createQuickSearchController(deps: QuickSearchDeps) {
  let state: QuickSearchState = {
    open: false,
    query: "",
    scope: "all",
    status: "idle",
    items: [],
    selectedIndex: 0,
    error: "",
  };
  let requestSeq = 0;
  const debounceMs = Math.max(0, deps.debounceMs ?? 0);
  const tier0GraceMs = Math.max(0, deps.tier0GraceMs ?? TIER0_COALESCING_GRACE_MS);
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingDebounced:
    | { trimmed: string; scope: QuickSearchScope; seq: number; resolve: () => void }
    | undefined;
  let pendingEnter: { readonly seq: number; readonly inWorkshop: boolean } | undefined;
  let pendingShardSeq: number | undefined;
  let activeQuerySeq: number | undefined;
  let userMovedSelection = false;
  const listeners = new Set<() => void>();
  const emit = (patch: Partial<QuickSearchState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  const clearPendingGrace = () => {
    if (graceTimer !== undefined) {
      clearTimeout(graceTimer);
      graceTimer = undefined;
    }
  };

  const clearPendingDebounce = () => {
    clearPendingGrace();
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    const pending = pendingDebounced;
    pendingDebounced = undefined;
    pending?.resolve();
  };

  const clearPendingEnter = () => {
    pendingEnter = undefined;
  };

  const hydrateServeCmd3dAction = (trimmed: string, targetScope: QuickSearchScope, seq: number): void => {
    if (!/\bvllm\s+serve\b/i.test(trimmed) || /^vllm\s+serve$/i.test(trimmed)) return;
    if (state.items.some((item) => item.id === "action:hw3d-cmd")) return;
    const syncSan = sanitizeQuickSearchTextSync(trimmed);
    const sanitizedPromise = syncSan.pendingAst
      ? preloadYamlAstRedactor().then((fn) => (fn ? fn(trimmed).sanitized : null))
      : Promise.resolve(syncSan.sanitized);
    void Promise.all([sanitizedPromise, ensureBuildDeployHref()]).then(([sanitized, buildFn]) => {
      if (!sanitized || !buildFn) return;
      if (seq !== requestSeq || !state.open || (state.scope ?? "all") !== targetScope) return;
      if (state.items.some((item) => item.id === "action:hw3d-cmd")) return;
      const hwItem = buildServeCmd3dActionItem(sanitized, buildFn);
      if (!hwItem) return;
      const selectedId = state.items[state.selectedIndex]?.id;
      const doctorIdx = state.items.findIndex((item) => item.id === "action:doctor-check-cmd");
      const nextItems = [...state.items];
      if (doctorIdx >= 0) {
        nextItems.splice(doctorIdx + 1, 0, hwItem);
      } else {
        nextItems.push(hwItem);
      }
      const nextSelectedIndex =
        selectedId !== undefined
          ? Math.max(
              0,
              nextItems.findIndex((item) => item.id === selectedId),
            )
          : 0;
      emit({ items: nextItems, selectedIndex: nextSelectedIndex });
    });
  };

  const hydratePendingAstItems = (
    trimmed: string,
    targetScope: QuickSearchScope,
    seq: number,
    rebuildItems: () => QuickSearchItem[],
  ): void => {
    if (loadedAstSanitize || !needsYamlAstRedaction(trimmed)) return;
    void preloadYamlAstRedactor().then((fn) => {
      if (seq !== requestSeq || !state.open || (state.scope ?? "all") !== targetScope) return;
      if (state.query.trim() !== trimmed) return;
      if (!fn) {
        emit({
          status: "error",
          items: [],
          selectedIndex: 0,
          error: "完整安全脱敏模块加载失败，请点击重试（已阻止展示或提交未脱敏内容）。",
        });
        return;
      }
      const selectedId = state.items[state.selectedIndex]?.id;
      const nextItems = rebuildItems();
      const preservedIdx =
        selectedId !== undefined ? nextItems.findIndex((item) => item.id === selectedId) : -1;
      emit({ items: nextItems, selectedIndex: preservedIdx >= 0 ? preservedIdx : 0 });
    });
  };

  const normalizeExactArticleKey = (text: string): string =>
    text.trim().toLocaleLowerCase().replace(/\s+/g, " ");

  const isExactArticleTitleOrIdHit = (query: string, item: QuickSearchItem | undefined): boolean => {
    if (!item || item.how !== "exact") return false;
    if (item.type === "ask" || item.type === "tool" || item.type === "3d") return false;
    const q = normalizeExactArticleKey(query);
    if (!q) return false;
    const idNorm = normalizeExactArticleKey(item.id);
    const titleNorm = normalizeExactArticleKey(item.title);
    if (q === idNorm || q === titleNorm) return true;
    return q.replace(/^--/, "").replace(/-/g, "_") === idNorm.replace(/-/g, "_");
  };

  const appendOrPromoteAskEscapeHatch = (
    items: QuickSearchItem[],
    trimmed: string,
    opts?: { readonly isLiteralServeCmd?: boolean; readonly allowWhenNonConversational?: boolean },
  ): QuickSearchItem[] => {
    if (!deps.onAskAssistant || trimmed.length < 2) return items;
    const backendAvailable = deps.getBackendAvailable?.();
    const conversational = isConversationalAskQuery(trimmed);

    if (backendAvailable === "offline") {
      const offlineTarget = resolveOfflineAskTarget(items);
      if (!offlineTarget) return items;
      if (opts?.allowWhenNonConversational || conversational) {
        return [...items, buildSearchToAskItem(trimmed, backendAvailable, offlineTarget)];
      }
      return items;
    }

    if (!canSubmitLiveWikiChat(backendAvailable)) {
      if (items.length === 0 || opts?.allowWhenNonConversational || conversational) {
        return [...items, buildSearchToAskItem(trimmed, backendAvailable)];
      }
      return items;
    }

    const askItem = buildSearchToAskItem(trimmed, backendAvailable);
    const hasExactArticleHit = isExactArticleTitleOrIdHit(trimmed, items[0]);
    const promoteAsk =
      items.length === 0 || (!opts?.isLiteralServeCmd && !hasExactArticleHit && conversational);
    if (promoteAsk) return [askItem, ...items];
    if (opts?.allowWhenNonConversational) return [...items, askItem];
    return items;
  };

  const buildAsyncResultItems = (
    trimmed: string,
    scope: QuickSearchScope,
    hits: Hit[],
    pagesMeta?: ReadonlyArray<TieredPageMeta>,
  ): QuickSearchItem[] => {
    const typeById = new Map<string, string>();
    if (pagesMeta) {
      for (const m of pagesMeta) typeById.set(m.id, m.type);
    }
    for (const p of deps.getPages()) {
      typeById.set(p.id, p.type);
    }
    const wikiItems: QuickSearchItem[] = hits.map((h) => {
      const type = typeById.get(h.id) ?? "concept";
      return {
        id: h.id,
        title: h.title,
        type,
        typeLabel: TYPE_LABEL[type] ?? type,
        summary: h.summary,
        evidence: h.evidence,
        how: h.how,
      };
    });
    if (scope === "articles") {
      return appendOrPromoteAskEscapeHatch(wikiItems, trimmed, { allowWhenNonConversational: true });
    }

    const EXACT_ERROR_ACTION_IDS = new Set([
      "action:fault-507015",
      "action:fault-ei0002",
      "action:fault-ei0006",
      "action:fault-107030",
    ]);
    const actionItems = matchQuickSearchActionItems(trimmed);
    const isLiteralServeCmd = /^vllm\s+serve\s+\S/i.test(trimmed);
    const hasExactErrorAction = actionItems.some((a) => EXACT_ERROR_ACTION_IDS.has(a.id));
    const extraFaults = hasExactErrorAction ? [] : matchFaultSignatures(trimmed, 2, { strictCodeOnly: true });
    const hasPriorityFaultItems = hasExactErrorAction || extraFaults.length > 0;

    let items: QuickSearchItem[];
    if (hasPriorityFaultItems) {
      const orderedFaultCandidates = hasExactErrorAction
        ? [...actionItems, ...extraFaults]
        : [...extraFaults, ...actionItems];
      const seenRoutes = new Set<string>();
      const priorityFaultItems: QuickSearchItem[] = [];
      for (const candidate of orderedFaultCandidates) {
        if (candidate.route) {
          if (seenRoutes.has(candidate.route)) continue;
          seenRoutes.add(candidate.route);
        }
        priorityFaultItems.push(candidate);
      }
      items = [...priorityFaultItems, ...wikiItems.filter((w) => !seenRoutes.has(`/wiki/${w.id}`))];
    } else if (actionItems.length === 0) {
      items = wikiItems;
    } else if (wikiItems.length === 0 || isLiteralServeCmd) {
      const actionRoutes = new Set(actionItems.map((a) => a.route).filter(Boolean));
      items = [...actionItems, ...wikiItems.filter((w) => !actionRoutes.has(`/wiki/${w.id}`))];
    } else {
      const wikiRoutes = new Set(wikiItems.map((w) => `/wiki/${w.id}`));
      const dedupedActionItems = actionItems.filter(
        (a) => a.type === "tool" || a.type === "3d" || !a.route || !wikiRoutes.has(a.route),
      );
      items = [...wikiItems, ...dedupedActionItems];
    }

    // Surface first-class structured Ascend knobs in "all" scope
    // without duplicating already-present param pages.
    const existingParamNames = new Set(
      wikiItems
        .filter((w) => w.type === "param")
        .flatMap((w) => [w.id.toLowerCase(), w.title.toLowerCase().replace(/^--/, "").replace(/-/g, "_")]),
    );
    const extraKnobs = isLiteralServeCmd
      ? []
      : matchUnifiedCatalogKnobs(trimmed, 3, { strictIdentifierOnly: true }).filter((k) => {
          const norm = k.title.toLowerCase().replace(/^--/, "").replace(/-/g, "_");
          return !existingParamNames.has(norm) && !existingParamNames.has(norm.replace(/_/g, "-"));
        });
    if (extraKnobs.length > 0) {
      items = [...items, ...extraKnobs];
    }

    return appendOrPromoteAskEscapeHatch(items, trimmed, {
      isLiteralServeCmd,
      allowWhenNonConversational: true,
    });
  };

  const executeAsyncSearch = async (trimmed: string, scope: QuickSearchScope, seq: number): Promise<void> => {
    let tier0Emitted = false;
    try {
      if (seq !== requestSeq || !state.open) return;
      clearPendingGrace();
      let latestPagesMeta: ReadonlyArray<TieredPageMeta> | undefined;
      const limit = deps.limit ?? 8;

      const emitTier0Now = (snap: ProgressiveTier0Snapshot) => {
        if (seq !== requestSeq || !state.open) return;
        latestPagesMeta = snap.pagesMeta ?? latestPagesMeta;
        const items = buildAsyncResultItems(trimmed, scope, snap.hits, latestPagesMeta);
        tier0Emitted = true;
        pendingShardSeq = snap.isComplete ? undefined : seq;
        emit({ status: "ready", items, selectedIndex: 0, error: "" });
        hydratePendingAstItems(trimmed, scope, seq, () =>
          buildAsyncResultItems(trimmed, scope, snap.hits, latestPagesMeta),
        );
        if (scope !== "articles") hydrateServeCmd3dAction(trimmed, scope, seq);
      };

      const hits = deps.searchProgressive
        ? await deps.searchProgressive(trimmed, {
            limit,
            onTier0: (snap) => {
              if (seq !== requestSeq || !state.open) return;
              latestPagesMeta = snap.pagesMeta ?? latestPagesMeta;
              if (snap.isComplete) {
                clearPendingGrace();
                emitTier0Now(snap);
                return;
              }
              if (snap.hits.length === 0) return;
              clearPendingGrace();
              if (tier0GraceMs === 0) {
                emitTier0Now(snap);
              } else {
                graceTimer = setTimeout(() => {
                  graceTimer = undefined;
                  emitTier0Now(snap);
                }, tier0GraceMs);
              }
            },
          })
        : await deps.search(trimmed, { limit });

      if (seq !== requestSeq || !state.open) return;
      clearPendingGrace();
      if (pendingShardSeq === seq) pendingShardSeq = undefined;
      const prevSelectedId =
        tier0Emitted && userMovedSelection ? state.items[state.selectedIndex]?.id : undefined;
      const items = buildAsyncResultItems(trimmed, scope, hits, latestPagesMeta);
      const preservedIdx =
        prevSelectedId !== undefined ? items.findIndex((item) => item.id === prevSelectedId) : -1;
      emit({
        status: "ready",
        items,
        selectedIndex: preservedIdx >= 0 ? preservedIdx : 0,
        error: "",
      });
      hydratePendingAstItems(trimmed, scope, seq, () =>
        buildAsyncResultItems(trimmed, scope, hits, latestPagesMeta),
      );
      if (scope !== "articles") hydrateServeCmd3dAction(trimmed, scope, seq);
      if (pendingEnter?.seq === seq) {
        const commitWorkshop = pendingEnter.inWorkshop;
        pendingEnter = undefined;
        if (state.open && state.status === "ready" && state.items.length > 0) {
          pickItem(state.selectedIndex, { inWorkshop: commitWorkshop });
        }
      }
    } catch (error) {
      if (seq !== requestSeq || !state.open) return;
      clearPendingGrace();
      if (pendingShardSeq === seq) pendingShardSeq = undefined;
      const commitEnter = pendingEnter?.seq === seq ? pendingEnter : undefined;
      if (commitEnter) pendingEnter = undefined;
      if (tier0Emitted && state.status === "ready" && state.items.length > 0) {
        if (commitEnter) pickItem(state.selectedIndex, { inWorkshop: commitEnter.inWorkshop });
        return;
      }
      emit({
        status: "error",
        items: [],
        selectedIndex: 0,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const runQuery = async (
    rawQuery: string,
    scopeOverride?: QuickSearchScope,
    opts?: { readonly immediate?: boolean; readonly fromSnapshotRefresh?: boolean },
  ): Promise<void> => {
    clearPendingDebounce();
    clearPendingEnter();
    pendingShardSeq = undefined;
    activeQuerySeq = undefined;
    userMovedSelection = false;
    const scope: QuickSearchScope = scopeOverride ?? state.scope ?? "all";
    const trimmed = rawQuery.trim();
    const seq = ++requestSeq;
    if (!trimmed) {
      if (scope === "all") {
        emit({ query: rawQuery, scope, status: "idle", items: [], selectedIndex: 0, error: "" });
      } else {
        emit({
          query: rawQuery,
          scope,
          status: "ready",
          items: getScopeIdleItems(scope),
          selectedIndex: 0,
          error: "",
        });
      }
      return;
    }
    if (isOmniboxCommandQuery(trimmed)) {
      const cmdItems = matchQuickSearchCommands(trimmed);
      emit({ query: rawQuery, scope, status: "ready", items: cmdItems, selectedIndex: 0, error: "" });
      return;
    }
    const withScopedAskEscapeHatch = (scopedItems: QuickSearchItem[]): QuickSearchItem[] =>
      appendOrPromoteAskEscapeHatch(scopedItems, trimmed, { allowWhenNonConversational: false });

    if (scope === "knobs") {
      const buildKnobItems = () => withScopedAskEscapeHatch(matchUnifiedCatalogKnobs(trimmed, 12));
      const knobItems = buildKnobItems();
      emit({ query: rawQuery, scope, status: "ready", items: knobItems, selectedIndex: 0, error: "" });
      hydratePendingAstItems(trimmed, scope, seq, buildKnobItems);
      return;
    }
    if (scope === "faults") {
      const buildFaultItems = () => withScopedAskEscapeHatch(matchFaultSignatures(trimmed, 10));
      const faultItems = buildFaultItems();
      emit({ query: rawQuery, scope, status: "ready", items: faultItems, selectedIndex: 0, error: "" });
      hydratePendingAstItems(trimmed, scope, seq, buildFaultItems);
      return;
    }
    if (scope === "actions") {
      const buildActionItems = () => {
        const actionItems = matchQuickSearchActionItems(trimmed);
        const cmdMatches = matchQuickSearchCommands(`>${trimmed}`);
        const seen = new Set(actionItems.map((x) => x.id));
        return withScopedAskEscapeHatch([...actionItems, ...cmdMatches.filter((c) => !seen.has(c.id))]);
      };
      const merged = buildActionItems();
      emit({ query: rawQuery, scope, status: "ready", items: merged, selectedIndex: 0, error: "" });
      hydratePendingAstItems(trimmed, scope, seq, buildActionItems);
      hydrateServeCmd3dAction(trimmed, scope, seq);
      return;
    }

    emit({ query: rawQuery, scope, status: "loading", items: [], selectedIndex: 0, error: "" });
    if (!opts?.fromSnapshotRefresh) {
      activeQuerySeq = seq;
    }
    if (!opts?.immediate && debounceMs > 0) {
      await new Promise<void>((resolve) => {
        pendingDebounced = { trimmed, scope, seq, resolve };
        debounceTimer = setTimeout(() => {
          debounceTimer = undefined;
          pendingDebounced = undefined;
          if (seq !== requestSeq || !state.open) {
            resolve();
            return;
          }
          void executeAsyncSearch(trimmed, scope, seq).finally(resolve);
        }, debounceMs);
      });
      return;
    }
    await executeAsyncSearch(trimmed, scope, seq);
  };

  const openSearch = (initialQuery = "", initialScope: QuickSearchScope = "all") => {
    clearPendingDebounce();
    clearPendingEnter();
    pendingShardSeq = undefined;
    activeQuerySeq = undefined;
    userMovedSelection = false;
    requestSeq++;
    const trimmed = initialQuery.trim();
    deps.preloadTier0?.();
    void preloadYamlAstRedactor();
    emit({
      open: true,
      query: initialQuery,
      scope: initialScope,
      status: initialScope === "all" ? "idle" : "ready",
      items: initialScope === "all" ? [] : getScopeIdleItems(initialScope),
      selectedIndex: 0,
      error: "",
    });
    if (trimmed) {
      void runQuery(initialQuery, initialScope, { immediate: true });
    }
  };

  const setScope = (nextScope: QuickSearchScope) => {
    if (!state.open || (state.scope ?? "all") === nextScope) return;
    void runQuery(state.query, nextScope, { immediate: true });
  };

  const closeSearch = ({ restoreFocus = true }: { restoreFocus?: boolean } = {}) => {
    clearPendingDebounce();
    clearPendingEnter();
    pendingShardSeq = undefined;
    activeQuerySeq = undefined;
    userMovedSelection = false;
    if (!state.open) return;
    requestSeq++;
    emit({ open: false, status: "idle", items: [], selectedIndex: 0, error: "" });
    if (restoreFocus) deps.onRestoreFocus?.();
  };

  const dispose = () => {
    clearPendingDebounce();
    clearPendingEnter();
    pendingShardSeq = undefined;
    activeQuerySeq = undefined;
    requestSeq++;
  };

  const pickItem = (index: number, opts?: { readonly inWorkshop?: boolean }) => {
    if (!state.open || state.status !== "ready") return;
    const item = state.items[index];
    if (!item) return;
    if (item.commandAction?.kind === "theme") {
      if (deps.onApplyTheme) {
        deps.onApplyTheme(item.commandAction.mode);
      } else if (item.commandAction.mode === "toggle") {
        toggleTheme();
      } else {
        applyTheme(item.commandAction.mode);
      }
      closeSearch({ restoreFocus: true });
      return;
    }
    if (item.commandAction?.kind === "ask") {
      const { prompt, pendingRawQuery, targetPageId, targetRoute } = item.commandAction;
      const meta =
        targetPageId !== undefined || targetRoute !== undefined
          ? {
              ...(targetPageId !== undefined ? { targetPageId } : {}),
              ...(targetRoute !== undefined ? { targetRoute } : {}),
            }
          : undefined;
      if (pendingRawQuery !== undefined) {
        const pickSeq = requestSeq;
        void preloadYamlAstRedactor().then((fn) => {
          if (pickSeq !== requestSeq || !state.open) return;
          if (!fn) {
            emit({
              status: "error",
              items: [],
              selectedIndex: 0,
              error: "完整安全脱敏模块加载失败，已取消提交；请检查网络后点击重试。",
            });
            return;
          }
          closeSearch({ restoreFocus: false });
          deps.onAskAssistant?.(fn(pendingRawQuery).sanitized, meta);
        });
        return;
      }
      closeSearch({ restoreFocus: false });
      deps.onAskAssistant?.(prompt, meta);
      return;
    }
    if (item.commandAction?.kind === "doctor-handoff") {
      const action = item.commandAction;
      if (action.pendingRawCommand !== undefined) {
        const pickSeq = requestSeq;
        void preloadYamlAstRedactor().then((fn) => {
          if (pickSeq !== requestSeq || !state.open) return;
          if (!fn) {
            emit({
              status: "error",
              items: [],
              selectedIndex: 0,
              error: "完整安全脱敏模块加载失败，已拦截未脱敏命令跳转；请检查网络后点击重试。",
            });
            return;
          }
          const sanitized = fn(action.pendingRawCommand!).sanitized;
          const cmdForDoctor = /\bvllm\s+serve\b/i.test(sanitized)
            ? sanitized
            : `vllm serve Qwen/Qwen3-32B ${sanitized.startsWith("-") ? sanitized : `--${sanitized}`}`;
          const hw = inferFenceHardwareFamily(cmdForDoctor);
          const ver = resolveQuickSearchCommandVersion(cmdForDoctor);
          const payload = workbenchHandoffStore.sendToDoctor({
            commandText: cmdForDoctor,
            hardwareFamily: hw,
            version: ver,
            sourceLabel: "快捷搜索 · Ctrl+K",
          });
          closeSearch({ restoreFocus: false });
          deps.onNavigate(`/tools?stage=deploy&handoffSeq=${payload.seq}&hw=${hw}&ver=${ver}`);
        });
        return;
      }
      closeSearch({ restoreFocus: false });
      const payload = workbenchHandoffStore.sendToDoctor({
        commandText: action.commandText,
        hardwareFamily: action.hardwareFamily,
        version: action.version,
        sourceLabel: "快捷搜索 · Ctrl+K",
      });
      deps.onNavigate(
        `/tools?stage=deploy&handoffSeq=${payload.seq}&hw=${action.hardwareFamily}&ver=${action.version}`,
      );
      return;
    }
    const activeQuery = state.query.trim();
    const locateInWorkshop = Boolean(opts?.inWorkshop);
    closeSearch({ restoreFocus: false });
    if (activeQuery && !item.route) {
      deps.onNavigate(item.id, {
        query: activeQuery,
        ...(locateInWorkshop ? { locateInWorkshop: true } : {}),
      });
    } else if (locateInWorkshop) {
      deps.onNavigate(item.route ?? item.id, { locateInWorkshop: true });
    } else {
      deps.onNavigate(item.route ?? item.id);
    }
  };

  const pickIntent = (card: OmniboxIntentCard) => {
    if (!state.open) return;
    if (card.commandAction?.kind === "doctor-handoff") {
      const action = card.commandAction;
      if (action.pendingRawCommand !== undefined) {
        const pickSeq = requestSeq;
        void preloadYamlAstRedactor().then((fn) => {
          if (pickSeq !== requestSeq || !state.open) return;
          if (!fn) {
            emit({
              status: "error",
              items: [],
              selectedIndex: 0,
              error: "完整安全脱敏模块加载失败，已拦截未脱敏命令跳转；请检查网络后点击重试。",
            });
            return;
          }
          const sanitized = fn(action.pendingRawCommand!).sanitized;
          const cmdForDoctor = /\bvllm\s+serve\b/i.test(sanitized)
            ? sanitized
            : `vllm serve Qwen/Qwen3-32B ${sanitized.startsWith("-") ? sanitized : `--${sanitized}`}`;
          const hw = inferFenceHardwareFamily(cmdForDoctor);
          const ver = resolveQuickSearchCommandVersion(cmdForDoctor);
          const payload = workbenchHandoffStore.sendToDoctor({
            commandText: cmdForDoctor,
            hardwareFamily: hw,
            version: ver,
            sourceLabel: "快捷搜索 · Ctrl+K",
          });
          closeSearch({ restoreFocus: false });
          deps.onNavigate(`/tools?stage=deploy&handoffSeq=${payload.seq}&hw=${hw}&ver=${ver}`);
        });
        return;
      }
      closeSearch({ restoreFocus: false });
      const payload = workbenchHandoffStore.sendToDoctor({
        commandText: action.commandText,
        hardwareFamily: action.hardwareFamily,
        version: action.version,
        sourceLabel: "快捷搜索 · Ctrl+K",
      });
      deps.onNavigate(
        `/tools?stage=deploy&handoffSeq=${payload.seq}&hw=${action.hardwareFamily}&ver=${action.version}`,
      );
      return;
    }
    closeSearch({ restoreFocus: false });
    deps.onNavigate(card.route);
  };

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    openSearch,
    closeSearch,
    setQuery: (nextQuery: string) => runQuery(nextQuery),
    setScope,
    selectIndex: (index: number) => {
      if (state.status !== "ready") return;
      if (index >= 0 && index < state.items.length && index !== state.selectedIndex) {
        userMovedSelection = true;
        emit({ selectedIndex: index });
      }
    },
    pickItem,
    pickIntent,
    reportError: (message: string) => {
      if (!state.open) return;
      emit({ status: "error", items: [], selectedIndex: 0, error: message });
    },
    retry: () => runQuery(state.query, undefined, { immediate: true }),
    onSnapshotChanged: () => {
      if (state.open && state.query.trim()) {
        void runQuery(state.query, undefined, { immediate: true, fromSnapshotRefresh: true });
      }
    },
    dispose,
    handleKeyDown: (event: QuickSearchKeyInput): boolean => {
      if (!state.open || event.isComposing || event.keyCode === 229) return false;
      if (event.key === "ArrowDown") {
        if (state.status !== "ready" || !state.items.length) return false;
        event.preventDefault();
        userMovedSelection = true;
        emit({ selectedIndex: (state.selectedIndex + 1) % state.items.length });
        return true;
      }
      if (event.key === "ArrowUp") {
        if (state.status !== "ready" || !state.items.length) return false;
        event.preventDefault();
        userMovedSelection = true;
        emit({ selectedIndex: (state.selectedIndex - 1 + state.items.length) % state.items.length });
        return true;
      }
      if (event.key === "Enter") {
        const inWorkshop = Boolean(event.shiftKey);
        if (pendingDebounced) {
          event.preventDefault();
          if (debounceTimer !== undefined) {
            clearTimeout(debounceTimer);
            debounceTimer = undefined;
          }
          const pending = pendingDebounced;
          pendingDebounced = undefined;
          pendingEnter = { seq: pending.seq, inWorkshop };
          void executeAsyncSearch(pending.trimmed, pending.scope, pending.seq).finally(pending.resolve);
          return true;
        }
        if (debounceMs > 0 && state.status === "loading" && activeQuerySeq === requestSeq) {
          event.preventDefault();
          pendingEnter = { seq: requestSeq, inWorkshop };
          return true;
        }
        if (
          state.status === "ready" &&
          pendingShardSeq === requestSeq &&
          !userMovedSelection &&
          activeQuerySeq === requestSeq
        ) {
          event.preventDefault();
          pendingEnter = { seq: requestSeq, inWorkshop };
          return true;
        }
        if (state.status === "error" && state.query.trim()) {
          event.preventDefault();
          void runQuery(state.query, undefined, { immediate: true });
          return true;
        }
        if (state.status === "ready" && state.items.length > 0 && state.items[state.selectedIndex]) {
          event.preventDefault();
          pickItem(state.selectedIndex, { inWorkshop });
          return true;
        }
        return false;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        closeSearch({ restoreFocus: true });
        return true;
      }
      return false;
    },
  };
}

export interface QuickSearchDialogProps {
  state: QuickSearchState;
  pageCount?: number | undefined;
  isStaticOffline?: boolean | undefined;
  dialogRef?: React.RefObject<HTMLDivElement | null>;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  listRef?: React.RefObject<HTMLDivElement | null>;
  onQueryChange: (query: string) => void;
  onScopeChange?: ((scope: QuickSearchScope) => void) | undefined;
  onSelectIndex: (index: number) => void;
  onPickItem: (index: number) => void;
  onPickIntent?: ((card: OmniboxIntentCard) => void) | undefined;
  onQuickNavigate?: ((route: string) => void) | undefined;
  onRetry: () => void;
  onClose: () => void;
  onInputKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
}

export function QuickSearchDialog({
  state,
  pageCount,
  isStaticOffline = false,
  dialogRef,
  inputRef,
  listRef,
  onQueryChange,
  onScopeChange,
  onSelectIndex,
  onPickItem,
  onPickIntent,
  onQuickNavigate,
  onRetry,
  onClose,
  onInputKeyDown,
}: QuickSearchDialogProps) {
  const [, setAstReadyTick] = useState(0);
  const queryNeedsAst = !loadedAstSanitize && needsYamlAstRedaction(state.query);
  useEffect(() => {
    if (!queryNeedsAst) return;
    const unsub = subscribeAstRedactorLoaded(() => setAstReadyTick((n) => n + 1));
    void preloadYamlAstRedactor();
    return unsub;
  }, [queryNeedsAst]);

  const resolvedPageCount =
    pageCount ?? new Set(Object.values(getBootstrapReaderMeta().canonicalByRouteId)).size;
  const activeScope: QuickSearchScope = state.scope ?? "all";
  const hasReadyItems = state.status === "ready" && state.items.length > 0;
  const intentCard = state.status !== "idle" ? detectOmniboxIntent(state.query) : null;
  const isCmdMode = isOmniboxCommandQuery(state.query);
  const emptyQuerySan =
    state.status === "ready" && state.items.length === 0 && !isCmdMode
      ? sanitizeQuickSearchTextSync(state.query.trim())
      : null;
  const activeOptionId =
    hasReadyItems && state.items[state.selectedIndex]
      ? `wiki-quick-search-option-${state.items[state.selectedIndex]!.id}`
      : undefined;

  return (
    <div className="wiki-quick-search-backdrop" data-testid="wiki-quick-search-backdrop">
      <button
        type="button"
        tabIndex={-1}
        className="wiki-quick-search-backdrop-scrim"
        data-testid="wiki-quick-search-scrim"
        aria-label="关闭全库快捷搜索"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        className="wiki-quick-search-dialog"
        data-testid="wiki-quick-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="全库快捷搜索"
        onKeyDown={(event) => {
          const native = event.nativeEvent;
          const controls = getModalTabbableElements(event.currentTarget);
          const active =
            typeof document !== "undefined" && document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
          handleModalDialogKeyDown({
            key: event.key,
            shiftKey: event.shiftKey,
            isComposing: native.isComposing,
            keyCode: native.keyCode,
            focusableCount: controls.length,
            activeFocusIndex: active ? controls.indexOf(active) : -1,
            preventDefault: () => event.preventDefault(),
            focusAt: (idx) => controls[idx]?.focus({ preventScroll: true }),
            onClose,
          });
        }}
      >
        <div className="wiki-quick-search-bar">
          <Search size={18} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            className="wiki-quick-search-input"
            role="combobox"
            aria-expanded={hasReadyItems}
            aria-controls="wiki-quick-search-listbox"
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            aria-label="搜索知识库全文"
            data-testid="wiki-quick-search-input"
            placeholder="输入篇章、CLI 参数 (--gpu-memory-utilization)、故障码 (EI0002) 或 > 指令…"
            value={state.query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                const idx = Number(event.key) - 1;
                const scopeSpec = QUICK_SEARCH_SCOPES[idx];
                if (scopeSpec && onScopeChange) {
                  event.preventDefault();
                  onScopeChange(scopeSpec.id);
                  return;
                }
              }
              onInputKeyDown(event);
            }}
          />
          <button type="button" className="wiki-quick-search-esc" onClick={onClose} aria-label="关闭快捷搜索">
            Esc
          </button>
        </div>

        <div
          className="qs-scope-tabs"
          role="tablist"
          aria-label="搜索范围筛选"
          data-testid="wiki-quick-search-scopes"
        >
          {QUICK_SEARCH_SCOPES.map((tab, idx) => {
            const selected = activeScope === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                data-testid={`wiki-quick-search-scope-${tab.id}`}
                className={`qs-scope-tab${selected ? " is-active" : ""}`}
                onClick={() => {
                  onScopeChange?.(tab.id);
                  inputRef?.current?.focus({ preventScroll: true });
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                    event.preventDefault();
                    const dir = event.key === "ArrowRight" ? 1 : -1;
                    const next =
                      QUICK_SEARCH_SCOPES[
                        (idx + dir + QUICK_SEARCH_SCOPES.length) % QUICK_SEARCH_SCOPES.length
                      ];
                    if (next) onScopeChange?.(next.id);
                  }
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="wiki-quick-search-body">
          {intentCard && (
            <button
              type="button"
              className={`qs-intent-card${intentCard.kind === "fault" ? " is-fault" : ""}`}
              data-testid="wiki-quick-search-intent-card"
              data-intent-kind={intentCard.kind}
              data-intent-route={intentCard.route}
              onClick={() => onPickIntent?.(intentCard)}
            >
              <span className="qs-intent-head">
                <strong className="qs-intent-title">{intentCard.title}</strong>
                <span className="qs-intent-badge">{intentCard.badge}</span>
              </span>
              <span className="qs-intent-summary">{intentCard.summary}</span>
            </button>
          )}

          {state.status === "idle" && (
            <div className="qs-idle-panel">
              <p className="wiki-quick-search-hint">
                输入关键词检索全库（如 <code className="wiki-quick-search-code">RoPE</code>、
                <code className="wiki-quick-search-code">W8A8</code>、
                <code className="wiki-quick-search-code">AllReduce</code>、
                <code className="wiki-quick-search-code">--enforce-eager</code>），输入{" "}
                <code className="wiki-quick-search-code">&gt; theme</code> /{" "}
                <code className="wiki-quick-search-code">&gt; tools</code> 执行全站指令，或直接粘贴启动命令 /
                报错堆栈。
              </p>
              <div className="qs-idle-presets">
                {[
                  { label: "KV Cache", q: "kv-cache" },
                  { label: "HCCL Buffer", q: "hccl" },
                  { label: "--gpu-memory-utilization", q: "--gpu-memory-utilization" },
                  { label: "> tools", q: "> tools" },
                  { label: "> theme", q: "> theme" },
                ].map((preset) => (
                  <button
                    key={preset.q}
                    type="button"
                    className="qs-preset-chip"
                    onClick={() => onQueryChange(preset.q)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              {onQuickNavigate && (
                <div className="qs-curated-list">
                  <p className="qs-curated-heading">常用直达</p>
                  {[
                    {
                      badge: "星图",
                      kind: "3d",
                      title: `打开知识导览星图 · ${resolvedPageCount} 篇因果星象全景与上下游依赖`,
                      meta: "导览星图",
                      route: "/wiki?view=graph",
                    },
                    {
                      badge: "工作台",
                      kind: "tool",
                      title: "推理工作台 · 物理部署显存算账、参数校验与性能仿真",
                      meta: "WORKBENCH",
                      route: "/tools",
                    },
                    {
                      badge: "篇章",
                      kind: "doc",
                      title: "KV Cache 显存预算：冷启动第 7 步逐项扣算",
                      meta: "v0.34→main",
                      route: "/wiki/kv-cache-memory-profiling",
                    },
                    {
                      badge: "3D",
                      kind: "3d",
                      title: "一条请求 R1：从分词到流式吐字的完整旅程",
                      meta: "3D STUDIO",
                      route: "/wiki/one-request",
                    },
                    {
                      badge: "EI0002",
                      kind: "fault",
                      title: "EI0002 · HCCL Notify wait execute timeout（群卡假死级联）",
                      meta: "CASCADE",
                      route: "/wiki/inference-troubleshooting",
                    },
                  ].map((entry) => (
                    <button
                      key={entry.route}
                      type="button"
                      className="qs-curated-row"
                      onClick={() => onQuickNavigate(entry.route)}
                    >
                      <span className={`qs-curated-badge is-${entry.kind}`}>{entry.badge}</span>
                      <span className="qs-curated-title">{entry.title}</span>
                      <span className="qs-curated-meta">{entry.meta}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {state.status === "loading" && (
            <p className="wiki-quick-search-hint" role="status">
              正在载入检索索引并匹配…
            </p>
          )}

          {state.status === "error" && (
            <div className="wiki-quick-search-error" role="alert">
              <p className="wiki-quick-search-error-msg">{state.error || "检索索引加载失败，请重试。"}</p>
              <button
                type="button"
                className="wiki-quick-search-retry-btn"
                data-testid="wiki-quick-search-retry"
                onClick={onRetry}
              >
                重试加载
              </button>
            </div>
          )}

          {state.status === "ready" && state.items.length === 0 && (
            <p className="wiki-quick-search-hint" role="status">
              {isCmdMode
                ? "未匹配到指令，可尝试 > theme、> basalt、> porcelain、> tools。"
                : emptyQuerySan?.pendingAst
                  ? "未找到匹配的页面，正在完成输入安全脱敏…"
                  : isStaticOffline
                    ? `未找到与「${emptyQuerySan?.sanitized ?? ""}」匹配的页面；当前为纯静态离线构建（无在线问答服务），可尝试缩写、参数名或相近术语。`
                    : `未找到与「${emptyQuerySan?.sanitized ?? ""}」匹配的页面，可尝试缩写、参数名或相近术语。`}
            </p>
          )}

          {hasReadyItems && (
            <div
              ref={listRef}
              id="wiki-quick-search-listbox"
              className="wiki-quick-search-list"
              role="listbox"
              aria-label="搜索结果"
            >
              {state.items.map((item, idx) => {
                const selected = idx === state.selectedIndex;
                const isAskBridge = item.type === "ask";
                const showMatchesDivider =
                  idx === 1 && state.items[0]?.type === "ask" && state.items.length > 1;
                return (
                  <div key={item.id} className="qs-option-wrap" role="presentation">
                    {showMatchesDivider && (
                      <p className="qs-matches-divider" aria-hidden="true">
                        匹配的篇章、参数与故障签名
                      </p>
                    )}
                    <button
                      id={`wiki-quick-search-option-${item.id}`}
                      type="button"
                      tabIndex={-1}
                      role="option"
                      aria-selected={selected}
                      data-testid={isAskBridge ? "wiki-quick-search-ask-item" : "wiki-quick-search-item"}
                      className={`wiki-quick-search-item${isAskBridge ? " is-ask-bridge" : ""}${selected ? " is-selected" : ""}`}
                      onMouseEnter={() => onSelectIndex(idx)}
                      onClick={() => onPickItem(idx)}
                    >
                      {isAskBridge ? (
                        <span className="qs-ask-row">
                          <span className="wiki-quick-search-type is-ask">{item.typeLabel}</span>
                          <span className="qs-ask-copy">
                            <strong className="wiki-quick-search-title">{item.title}</strong>
                            {item.summary && (
                              <span className="wiki-quick-search-summary">{item.summary}</span>
                            )}
                          </span>
                          <kbd className="qs-ask-enter">↵</kbd>
                        </span>
                      ) : (
                        <>
                          <span className="wiki-quick-search-item-head">
                            <strong className="wiki-quick-search-title">{item.title}</strong>
                            <span className="wiki-quick-search-badges">
                              <span
                                className={`wiki-quick-search-type${
                                  item.type === "tool"
                                    ? " is-tool"
                                    : item.type === "3d"
                                      ? " is-3d"
                                      : item.type === "knob"
                                        ? " is-knob"
                                        : item.type === "fault"
                                          ? " is-fault"
                                          : ""
                                }`}
                                style={
                                  item.type === "cmd"
                                    ? {
                                        background: "var(--color-kv-soft)",
                                        color: "var(--color-kv-ink)",
                                        fontWeight: 600,
                                      }
                                    : undefined
                                }
                                data-testid={
                                  item.type === "tool" || item.type === "3d"
                                    ? "wiki-quick-search-action-badge"
                                    : item.type === "cmd"
                                      ? "wiki-quick-search-command-badge"
                                      : item.type === "knob"
                                        ? "wiki-quick-search-knob-badge"
                                        : item.type === "fault"
                                          ? "wiki-quick-search-fault-badge"
                                          : undefined
                                }
                              >
                                {item.typeLabel}
                              </span>
                              {item.meta ? <span className="wiki-quick-search-meta">{item.meta}</span> : null}
                              {item.evidence ? (
                                <span className="wiki-quick-search-ev">{`[${item.evidence}]`}</span>
                              ) : null}
                            </span>
                          </span>
                          {item.summary && <span className="wiki-quick-search-summary">{item.summary}</span>}
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <footer className="wiki-quick-search-foot" aria-hidden="true">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> 移动
          </span>
          <span>
            <kbd>↵</kbd> 发起问答 / 直达
          </span>
          <span>
            <kbd>Shift ↵</kbd> 在工坊定位篇章
          </span>
          <span>
            <kbd>&gt;</kbd> 指令模式
          </span>
          <span>
            <kbd>Esc</kbd> 关闭
          </span>
        </footer>
      </div>
    </div>
  );
}

export interface QuickSearchOpenRequest {
  readonly query?: string | undefined;
  readonly origin?: HTMLElement | null | undefined;
  readonly nonce: number;
}

export function WikiQuickSearch({
  pages,
  revision,
  slot,
  onAfterNavigate,
  initialOpenRequest,
}: {
  pages?: readonly RegistryEntry[] | undefined;
  revision?: string | undefined;
  slot?: HTMLElement | null | undefined;
  onAfterNavigate?: (() => void) | undefined;
  initialOpenRequest?: QuickSearchOpenRequest | null | undefined;
}) {
  const bootstrapMeta = useSyncExternalStore(
    subscribeBootstrapReaderMeta,
    getBootstrapReaderMeta,
    getBootstrapReaderMeta,
  );
  const effectiveRevision = revision ?? bootstrapMeta.revision;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;
  const assistant = useOptionalWikiAssistant();
  const assistantRef = useRef(assistant);
  assistantRef.current = assistant;
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const afterNavRef = useRef(onAfterNavigate);
  afterNavRef.current = onAfterNavigate;

  const returnFocusRef = useRef<HTMLElement | null>(null);
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);

  const navigateQuickTarget = useCallback(
    (target: string, meta?: { readonly query?: string; readonly locateInWorkshop?: boolean }) => {
      afterNavRef.current?.();
      const here = pathRef.current;
      const local = here === "/journey" || (import.meta.env.DEV && here === "/dev/water-town");
      const locate = local || Boolean(meta?.locateInWorkshop);
      if (locate && !target.includes("?view=graph")) {
        const rawWikiId = target.startsWith("/wiki/")
          ? target.slice("/wiki/".length).split(/[?#]/, 1)[0]
          : !target.startsWith("/")
            ? target.split(/[?#]/, 1)[0]
            : undefined;
        const matchedPageId = rawWikiId
          ? (pagesRef.current?.find((p) => p.id === rawWikiId || p.legacyIds?.includes(rawWikiId))?.id ??
            resolveKnownWikiRouteId(rawWikiId))
          : undefined;
        if (matchedPageId) {
          navigate({
            pathname: local ? here : "/journey",
            search: `?node=${encodeURIComponent(matchedPageId)}`,
          });
          return;
        }
      }
      const dest = target.startsWith("/") ? target : `/wiki/${target}`;
      if (meta?.query && dest.startsWith("/wiki/") && !dest.includes("#")) {
        navigate(dest, { state: { quickSearchQuery: meta.query, quickSearchNonce: Date.now() } });
        return;
      }
      navigate(dest);
    },
    [navigate],
  );

  const navigateQuickTargetRef = useRef(navigateQuickTarget);
  navigateQuickTargetRef.current = navigateQuickTarget;

  const [controller] = useState(() =>
    createQuickSearchController({
      debounceMs: QUICK_SEARCH_DEBOUNCE_MS,
      search: (q, opts) => retrieve(q, opts),
      searchProgressive: (q, opts) => retrieveProgressive(q, { ...opts, cancelPrevious: true }),
      preloadTier0: () => {
        void preloadSearchTier0();
      },
      getPages: () =>
        pagesRef.current && pagesRef.current.length > 0 ? pagesRef.current : getSearchPagesMeta(),
      onNavigate: (target, meta) => {
        navigateQuickTargetRef.current(target, meta);
      },
      onAskAssistant: (prompt, meta) => {
        const ctx = assistantRef.current;
        if (!ctx) return;
        if (ctx.backendAvailable === "offline") {
          const targetRoute =
            meta?.targetRoute ?? (meta?.targetPageId ? `/wiki/${meta.targetPageId}` : undefined);
          if (targetRoute && pathRef.current !== targetRoute) {
            afterNavRef.current?.();
            navigate(targetRoute);
          }
          ctx.openEvidenceForPage(meta?.targetPageId ?? ctx.wikiHost?.currentId);
          return;
        }
        ctx.openChat({ prompt, submit: true });
      },
      getBackendAvailable: () => assistantRef.current?.backendAvailable ?? "unknown",
      onRestoreFocus: () => {
        const target =
          returnFocusRef.current && document.contains(returnFocusRef.current)
            ? returnFocusRef.current
            : triggerBtnRef.current;
        returnFocusRef.current = null;
        requestAnimationFrame(() => {
          target?.focus({ preventScroll: true });
        });
      },
    }),
  );

  const [state, setState] = useState<QuickSearchState>(() => controller.getState());
  useEffect(() => controller.subscribe(() => setState(controller.getState())), [controller]);
  useEffect(() => () => controller.dispose(), [controller]);

  // Re-run active query cleanly if a live snapshot publication updates the revision while modal is open
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision intentionally triggers re-query on snapshot swap.
  useEffect(() => {
    controller.onSnapshotChanged();
  }, [controller, effectiveRevision]);

  useLayoutEffect(() => {
    setHeaderSlot(slot ?? document.getElementById("reader-quick-search-slot"));
  }, [slot]);

  const openFromTrigger = useCallback(
    (origin?: HTMLElement | null, initialQuery = "") => {
      returnFocusRef.current =
        origin ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : triggerBtnRef.current);
      controller.openSearch(initialQuery);
    },
    [controller],
  );

  const handledInitialNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!initialOpenRequest || handledInitialNonceRef.current === initialOpenRequest.nonce) return;
    handledInitialNonceRef.current = initialOpenRequest.nonce;
    returnFocusRef.current =
      initialOpenRequest.origin ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : triggerBtnRef.current);
    controller.openSearch(initialOpenRequest.query ?? "");
  }, [controller, initialOpenRequest]);

  useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (isQuickSearchShortcut(event)) {
        event.preventDefault();
        if (controller.getState().open) {
          controller.closeSearch({ restoreFocus: true });
        } else {
          openFromTrigger(document.activeElement instanceof HTMLElement ? document.activeElement : null);
        }
        return;
      }
      if (controller.getState().open && !event.defaultPrevented) {
        const controls = getModalTabbableElements(dialogRef.current);
        const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        handleModalDialogKeyDown({
          key: event.key,
          shiftKey: event.shiftKey,
          isComposing: event.isComposing,
          keyCode: event.keyCode,
          focusableCount: controls.length,
          activeFocusIndex: active ? controls.indexOf(active) : -1,
          preventDefault: () => event.preventDefault(),
          focusAt: (idx) => controls[idx]?.focus({ preventScroll: true }),
          onClose: () => controller.closeSearch({ restoreFocus: true }),
        });
      }
    };
    const onOpenCustom = (event: Event) => {
      const detail = (event as CustomEvent<OpenQuickSearchDetail>).detail;
      openFromTrigger(detail?.origin ?? null, typeof detail?.query === "string" ? detail.query.trim() : "");
    };
    window.addEventListener("keydown", onWindowKeyDown);
    window.addEventListener(OPEN_QUICK_SEARCH_EVENT, onOpenCustom);
    return () => {
      window.removeEventListener("keydown", onWindowKeyDown);
      window.removeEventListener(OPEN_QUICK_SEARCH_EVENT, onOpenCustom);
    };
  }, [controller, openFromTrigger]);

  useEffect(() => {
    if (!state.open) return;
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [state.open]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: status transitions (e.g. retry button unmounting) must keep focus inside modal.
  useLayoutEffect(() => {
    if (!state.open) return;
    const active = document.activeElement;
    if (!active || active === document.body || !dialogRef.current?.contains(active)) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [state.open, state.status]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: selectedIndex scroll sync runs when active option moves.
  useEffect(() => {
    if (!state.open) return;
    listRef.current
      ?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [state.open, state.selectedIndex]);

  const shortcutHint =
    typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent)
      ? "⌘K"
      : "Ctrl K";

  const triggerButton = (
    <button
      ref={triggerBtnRef}
      type="button"
      className="reader-quick-search-trigger optical-tool-btn optical-cmd-trigger"
      data-testid="wiki-quick-search-trigger"
      aria-label="打开全库快捷搜索"
      aria-haspopup="dialog"
      aria-expanded={state.open}
      onMouseEnter={() => {
        void preloadSearchTier0();
      }}
      onFocus={() => {
        void preloadSearchTier0();
      }}
      onClick={(event) => openFromTrigger(event.currentTarget)}
    >
      <span className="optical-cmd-placeholder">检索源码、参数、故障码…</span>
      <kbd className="optical-kbd">{shortcutHint}</kbd>
    </button>
  );

  return (
    <>
      {headerSlot ? createPortal(triggerButton, headerSlot) : triggerButton}
      {state.open &&
        typeof document !== "undefined" &&
        createPortal(
          <QuickSearchDialog
            state={state}
            pageCount={pages && pages.length > 0 ? pages.length : undefined}
            isStaticOffline={assistant?.backendAvailable === "offline"}
            dialogRef={dialogRef}
            inputRef={inputRef}
            listRef={listRef}
            onQueryChange={(q) => void controller.setQuery(q)}
            onScopeChange={(scope) => controller.setScope(scope)}
            onSelectIndex={(idx) => controller.selectIndex(idx)}
            onPickItem={(idx) => {
              controller.pickItem(idx);
            }}
            onPickIntent={(card) => {
              controller.pickIntent(card);
            }}
            onQuickNavigate={(route) => {
              controller.closeSearch({ restoreFocus: false });
              navigateQuickTarget(route);
            }}
            onRetry={() => {
              inputRef.current?.focus({ preventScroll: true });
              void controller.retry();
            }}
            onClose={() => controller.closeSearch({ restoreFocus: true })}
            onInputKeyDown={(event) => {
              const native = event.nativeEvent;
              controller.handleKeyDown({
                key: event.key,
                shiftKey: event.shiftKey,
                isComposing: native.isComposing,
                keyCode: native.keyCode,
                preventDefault: () => event.preventDefault(),
              });
            }}
          />,
          document.activeElement?.closest("dialog:modal") ??
            document.querySelector("dialog:modal") ??
            document.body,
        )}
    </>
  );
}
