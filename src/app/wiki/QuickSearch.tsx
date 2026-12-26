import { Search } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router";
import { preloadSearchTier0, retrieve, retrieveProgressive } from "../../content/wiki/index";
import type { Hit, RetrieveOptions } from "../../content/wiki/retrieve";
import type { RegistryEntry } from "../../content/wiki/schema";
import type { TieredPageMeta } from "../../content/wiki/tiered-index";
import { applyTheme, getTheme, type ThemeMode, toggleTheme } from "../../design/theme";
import { QUICK_SEARCH_KNOB_CATALOG, type QuickSearchKnobEntry } from "../../sim/catalog/quickSearchCatalog";
import { sanitizeDiagnosticText } from "../../sim/shared/diagnosticSanitizer";
import { matchDeployPresetModelKey } from "../model/presetModelMatcher";
import { getQuickPresetHardwareHref, getQuickTpHardwareHref } from "../model/quickSearchDeployHrefs";
import { buildQuickDoctorSingleShareRoute } from "../tools/quickDoctorLink";
import { workbenchHandoffStore } from "../tools/workbenchHandoffStore";
import type { BackendAvailability } from "./api";
import { useOptionalWikiAssistant } from "./assistant-context";
import {
  isQuickSearchShortcut,
  OPEN_QUICK_SEARCH_EVENT,
  type OpenQuickSearchDetail,
  requestOpenQuickSearch,
} from "./quickSearchEvents";
import "../../design/quick-search.css";

export { isQuickSearchShortcut, OPEN_QUICK_SEARCH_EVENT, type OpenQuickSearchDetail, requestOpenQuickSearch };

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
    };

export interface OmniboxIntentCard {
  readonly id: string;
  readonly kind: "doctor" | "troubleshoot";
  readonly badge: string;
  readonly title: string;
  readonly summary: string;
  readonly route: string;
  readonly handoffLogText?: string | undefined;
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
  onNavigate: (id: string) => void;
  onApplyTheme?: (mode: "toggle" | ThemeMode) => void;
  onAskAssistant?: ((prompt: string) => void) | undefined;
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

function buildSearchToAskItem(query: string, backendAvailable?: BackendAvailability): QuickSearchItem {
  const isOffline = backendAvailable === "offline";
  const safeQuery = sanitizeDiagnosticText(query).sanitized;
  return {
    id: "action:ask-assistant",
    title: `✦ 直接向知识库问答深挖：「${safeQuery}」`,
    type: "ask",
    typeLabel: "知识问答",
    summary: isOffline
      ? "打开研究副驾抽屉并定位相关 AST 源码证据"
      : "综合当前篇章、AST 源码行号与真机账本生成机制分析",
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
  kind: "tool" | "3d",
  title: string,
  summary: string,
  route: string,
): QuickSearchItem {
  return {
    id,
    title,
    type: kind,
    typeLabel: kind === "3d" ? "3D" : "工具",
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
    keywords: ["tools", "workbench", "工作台", "工具", "模型部署", "昇腾", "导入模型", "ModelSlim"],
    title: "> tools — 推理工作台",
    summary: "选择或导入模型，对比量化精度、并行方式与部署拓扑",
    route: "/tools",
  },
  {
    id: "cmd:performance",
    keywords: ["performance", "容量规划", "性能", "QPS", "TTFT", "TPOT", "吞吐", "副本", "负载"],
    title: "> performance — 性能分析",
    summary: "设置服务目标，对照 A3 公开实测，估算吞吐需求与副本数",
    route: "/tools?view=performance",
  },
  {
    id: "cmd:doctor",
    keywords: ["doctor", "config", "体检", "配置体检"],
    title: "> doctor — 启动配置检查",
    summary: "静态校验 vllm serve 命令参数冲突、静默改写与 P/D 联检",
    route: "/tools?tab=doctor",
  },
  {
    id: "cmd:calc",
    keywords: ["calc", "calculator", "算账", "算容量", "显存"],
    title: "> calc — 显存与容量明细",
    summary: "7 级冷启动显存账目、并发容量与 Roofline 算力瓶颈推演",
    route: "/tools?task=memory",
  },
  {
    id: "cmd:radar",
    keywords: ["radar", "knobs", "开关", "雷达", "调优"],
    title: "> radar — 昇腾参数与验证",
    summary: "按吞吐 / 延迟 / 显存目标筛选 vLLM-Ascend 核心开关与联动风险",
    route: "/tools?tab=knobs",
  },
  {
    id: "cmd:troubleshoot",
    keywords: ["troubleshoot", "logs", "timeline", "排障", "示波器", "故障"],
    title: "> troubleshoot — 日志排障",
    summary: "从多卡日志核对最早的异常、对应 Rank 和后续超时",
    route: "/tools?tab=troubleshoot",
  },
  {
    id: "cmd:wargame",
    keywords: ["wargame", "incident", "闯关", "实战"],
    title: "> wargame — 故障案例练习",
    summary: "根据示例日志修正启动命令，回查源码依据",
    route: "/tools?tab=wargame",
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

export function detectOmniboxIntent(rawQuery: string): OmniboxIntentCard | null {
  const q = rawQuery.trim();
  if (!q || isOmniboxCommandQuery(q)) return null;

  const hasHardErrorSignal =
    /\b(?:ei0002|ei0006|ei0004|ei0009|ej0001|507015)\b|traceback\s*\(most recent call last\)|\btraceback\b|runtimeerror|outofmemoryerror|notify\s+wait\s+execute\s+timeout/i.test(
      q,
    );
  const hasHcclSignal = /(?:^|[^a-z0-9])hccl(?:$|[^a-z0-9_]|_)/i.test(q);
  const hasCliSignal =
    /\bvllm\s+serve\b|(?:--)?tensor[-_]parallel[-_]size\b|^(?:-tp|--tp)(?:\s|=|:|$)|--gpu-memory-utilization\b|--max-model-len\b|--max-num-batched-tokens\b|--enable-expert-parallel\b/i.test(
      q,
    );

  if (hasHardErrorSignal || (!hasCliSignal && hasHcclSignal)) {
    const { sanitized } = sanitizeDiagnosticText(q);
    const isPastedSnippet =
      sanitized.includes("\n") ||
      /traceback|runtimeerror|error|exception|rank\s*\d/i.test(sanitized) ||
      sanitized.length >= 24;
    const fixtureRoute = /\b(?:ei0002|ei0006|507015)\b/i.test(q)
      ? "/tools?tab=troubleshoot&fixture=multi-rank-hccl-rank3-fault"
      : hasHcclSignal
        ? "/tools?tab=troubleshoot&fixture=pure-hccl-timeout-no-primary"
        : "/tools?tab=troubleshoot";
    return {
      id: "intent:troubleshoot",
      kind: "troubleshoot",
      badge: "报错特征识别",
      title: "送入排障示波器 →",
      summary: isPastedSnippet
        ? "自动脱敏并载入报错上下文，剥离连坐超时、定位真实首错 Rank"
        : "命中昇腾报错 / 集合通信特征，打开排障示波器对照首错根因",
      route: isPastedSnippet ? "/tools?tab=troubleshoot" : fixtureRoute,
      handoffLogText: isPastedSnippet ? sanitized : undefined,
    };
  }

  if (hasCliSignal) {
    const isBareKeyword = /^vllm\s+serve$/i.test(q);
    const { sanitized } = sanitizeDiagnosticText(q);
    let doctorRoute = "/tools?tab=doctor";
    if (!isBareKeyword) {
      const cmdForDoctor = /\bvllm\s+serve\b/i.test(sanitized)
        ? sanitized
        : `vllm serve Qwen/Qwen3-32B ${sanitized.startsWith("-") ? sanitized : `--${sanitized}`}`;
      const shareRes = buildQuickDoctorSingleShareRoute({
        hardwareFamily: "A2",
        version: "v0.30.0",
        modelHint: "auto",
        commandText: cmdForDoctor,
      });
      if (shareRes.ok) {
        doctorRoute = `/tools?${shareRes.params.toString()}`;
      }
    }
    return {
      id: "intent:doctor",
      kind: "doctor",
      badge: "启动参数识别",
      title: "送入配置体检 Config Doctor →",
      summary: "自动脱敏密钥与 IP，静态检查 TP/PP/EP 冲突、静默失效参数与推荐处方 Diff",
      route: doctorRoute,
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
  const hwHref = stripHashPrefix(buildFn(sanitized, { hardwareFamily: "A2" }));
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
          "打开配置体检台：检查 vllm serve 启动参数与耦合陷阱",
          "粘贴完整启动命令即可校验 TP/PP/EP 整除、量化精度与版本兼容",
          "/tools?tab=doctor",
        ),
      );
    } else {
      const { sanitized } = sanitizeDiagnosticText(q);
      const shareRes = buildQuickDoctorSingleShareRoute({
        hardwareFamily: "A2",
        version: "v0.30.0",
        modelHint: "auto",
        commandText: sanitized,
      });
      const doctorRoute = shareRes.ok ? `/tools?${shareRes.params.toString()}` : "/tools?tab=doctor";
      actions.push(
        makeActionItem(
          "action:doctor-check-cmd",
          "tool",
          "送去配置体检台：体检这条 vllm serve 命令",
          "自动脱敏并带入当前命令，静态检查参数冲突、静默反量化与通信域隐患",
          doctorRoute,
        ),
      );
      if (cachedBuildDeployHref) {
        const hwItem = buildServeCmd3dActionItem(sanitized, cachedBuildDeployHref);
        if (hwItem) actions.push(hwItem);
      }
    }
    return actions.slice(0, 2);
  }

  // 2. 明确报错特征码（507015 / EI0006 / HCCL / OOM / ACLGraph）
  if (/\b507015\b/i.test(q)) {
    actions.push(
      makeActionItem(
        "action:troubleshoot-507015",
        "tool",
        "故障排查工作台：定位 507015 / Runtime 算子异常首错卡",
        "按多卡时间戳还原真实首错 Rank，剥离次生连坐超时",
        "/tools?tab=troubleshoot&fixture=multi-rank-hccl-rank3-fault",
      ),
    );
  }
  if (/\bei0006\b|notify\s+wait\s+execute\s+timeout/i.test(q)) {
    actions.push(
      makeActionItem(
        "action:troubleshoot-ei0006",
        "tool",
        "故障排查工作台：甄别多卡 EI0006 超时假象与真凶 Rank",
        "自动比对各卡报错时间线，防止误把等待超时的从属卡当成根因",
        "/tools?tab=troubleshoot&fixture=multi-rank-hccl-rank3-fault",
      ),
    );
  }
  if (/\bei0002\b/i.test(q) && actions.length < 2) {
    actions.push(
      makeActionItem(
        "action:troubleshoot-ei0002",
        "tool",
        "排障示波器：诊断 EI0002 集合通信建链 / P2P 超时",
        "定位多卡建链超时、IP/端口不通或 Ranktable 初始化阻断",
        "/tools?tab=troubleshoot&fixture=multi-rank-hccl-rank3-fault",
      ),
    );
  }
  if (/\btraceback\b/i.test(q) && actions.length < 2) {
    actions.push(
      makeActionItem(
        "action:troubleshoot-traceback",
        "tool",
        "排障示波器：解析 Python Traceback 与昇腾算子栈帧",
        "自动脱敏凭据并提取首错 Rank、底层错误码与最小收敛处方",
        "/tools?tab=troubleshoot",
      ),
    );
  }
  if (/(?:^|[^a-z0-9])hccl(?:$|[^a-z0-9_]|_)/i.test(q) && actions.length < 2) {
    actions.push(
      makeActionItem(
        "action:troubleshoot-hccl",
        "tool",
        "故障排查工作台：诊断 HCCL 集合通信超时与通信域显存",
        "排查 EI0006 等待超时、跨机 RoCE 与通信域缓冲开销",
        "/tools?tab=troubleshoot&fixture=pure-hccl-timeout-no-primary",
      ),
      makeActionItem(
        "action:hw3d-hccl",
        "3d",
        "3D 硬件探索：查看昇腾机内 HCCS / 灵衢互联结构",
        "对照 Atlas 800T A2 / 800I A3 物理模组与集合通信分组",
        "/hardware?vendor=ascend&model=atlas-800t-a2&level=2",
      ),
    );
  }
  if (/(?:^|[^a-z0-9])oom(?:$|[^a-z0-9])|out\s+of\s+memory|outofmemoryerror/i.test(q) && actions.length < 2) {
    actions.push(
      makeActionItem(
        "action:troubleshoot-oom",
        "tool",
        "故障排查工作台：拆解权重期 / KV 期 / 录图期 NPU OOM",
        "区分冷启动权重溢出与 1−u 图捕获余量耗尽，给出直接收敛参数",
        "/tools?tab=troubleshoot&fixture=real-910b3-u090-aclgraph-oom",
      ),
      makeActionItem(
        "action:calc-oom",
        "tool",
        "部署算账台：核算权重、KV 池与 1−u 余量防 OOM",
        "调整 TP 档位、量化精度与 gpu_memory_utilization 观察显存水位",
        "/tools?tab=calculator",
      ),
    );
  }
  if (/\b(?:aclgraph|npugraph(?:_ex)?|capture_model)\b/i.test(q) && actions.length < 2) {
    actions.push(
      makeActionItem(
        "action:troubleshoot-aclgraph",
        "tool",
        "故障排查工作台：诊断 ACLGraph 图捕获冲突与余量溢出",
        "定位 capture_model 阶段显存穿透或 FA3 + FULL_DECODE_ONLY 互斥报错",
        "/tools?tab=troubleshoot&fixture=post-kv-aclgraph-oom",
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
        "部署算账台：试算 gpu_memory_utilization (u) 与 1−u 余量",
        "直观查看调高 u 扩增 KV 池与挤占 ACLGraph 图捕获余量的跷跷板边界",
        "/tools?tab=calculator",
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
      const { sanitized } = sanitizeDiagnosticText(q);
      const cmdForDoctor = /\bvllm\s+serve\b/i.test(sanitized)
        ? sanitized
        : `vllm serve Qwen/Qwen3-32B ${sanitized.startsWith("-") ? sanitized : `--${sanitized}`}`;
      const shareRes = buildQuickDoctorSingleShareRoute({
        hardwareFamily: "A2",
        version: "v0.30.0",
        modelHint: "auto",
        commandText: cmdForDoctor,
      });
      const doctorRoute = shareRes.ok ? `/tools?${shareRes.params.toString()}` : "/tools?tab=doctor";
      return [
        makeActionItem(
          "action:doctor-check-cmd",
          "tool",
          "送去配置体检台：诊断 TP 张量并行度参数越界或格式异常",
          "显式指定的 TP 参数超出 1..64 合法整数范围，不在算账台或 3D 视图中静默改写为默认档位",
          doctorRoute,
        ),
      ];
    }
    const tpSize = parsedTp ?? 4;
    const hwTitleHost = tpSize > 8 ? "Atlas A3 16-Die" : "Atlas 800T A2 整机";
    return [
      makeActionItem(
        "action:calc-tp",
        "tool",
        `部署算账台：对比 TP=${tpSize} 张量并行档位显存与吞吐`,
        "核算 QKV/MLP 列切行切、KV 头复制阈值与 HCCL All-Reduce 域开销",
        `/tools?tab=calculator&tp=${tpSize}`,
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
        "部署算账台：调节 max_num_batched_tokens 试算激活峰值",
        "评估单步批 token 上限对 profile_run 激活峰值与 Prefill 算力利用率的影响",
        "/tools?tab=calculator",
      ),
    ];
  }

  // 4. 预设模型名（与 hardwareDeployOverlay 共享严格边界匹配，拒绝 Distill / VL / V2 / V4 等混淆变体）
  const matchedPreset = matchDeployPresetModelKey(q, { allowShortMoeAlias: true });
  if (matchedPreset === "qwen3-235b-a22b") {
    const hw235 = getQuickPresetHardwareHref("qwen3-235b-a22b");
    return [
      makeActionItem(
        "action:calc-qwen3-235b",
        "tool",
        "部署算账台：加载 Qwen3-235B-A22B 核算 TP/PP/EP 显存",
        "94 层 128 专家 Top-8 MoE 旗舰在 Atlas A2/A3 上的切分与容量推演",
        "/tools?tab=calculator&preset=qwen3-235b-a22b&card=a3-die64g&precision=w8a8_dynamic&tp=8&pp=2&ep=1",
      ),
      makeActionItem(
        "action:hw3d-qwen3-235b",
        "3d",
        "3D 硬件透视：查看 Qwen3-235B-A22B 在 Atlas A3 16-Die 分片",
        "点选双芯模组任一 Die 查看 PP 层段、KV 头复制与 EP 路由专家分布",
        hw235,
      ),
    ];
  }
  if (matchedPreset === "qwen3-30b-a3b") {
    return [
      makeActionItem(
        "action:calc-qwen3-30b-a3b",
        "tool",
        "部署算账台：加载 Qwen3-30B-A3B (MoE) 算显存与并发",
        "48 层 128 专家 Top-8 稀疏激活模型显存、EP 通信与推荐命令",
        "/tools?tab=calculator&preset=qwen3-30b-a3b&tp=2&ep=1",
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
        "部署算账台：加载 Qwen3-32B 核算双卡/四卡 TP 方案",
        "64 层稠密主力模型在 Atlas A2/310P 上的显存预算与并发容量",
        "/tools?tab=calculator&preset=qwen3-32b&tp=2",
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
        "部署算账台：加载 Qwen3-8B 试算单卡显存与最大并发",
        "36 层标准 GQA 主线模型显存瀑布、KV 块数与启动命令生成",
        "/tools?tab=calculator&preset=qwen3-8b",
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
        "部署算账台：加载 Qwen3-0.6B 试算轻量单卡显存与吞吐",
        "28 层共享词表轻量模型在 Atlas A2 / 310P 上的并发容量推演",
        "/tools?tab=calculator&preset=qwen3-0.6b",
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
        "部署算账台：加载 DeepSeek-V3 MLA 样例核算低秩缓存与 EP",
        "对比 61 层 MLA 潜向量全卡驻留、256 路由专家 + 共享专家显存账本",
        "/tools?tab=calculator&preset=deepseek-v3-mla&card=a3-die64g&precision=w8a8_dynamic&tp=8&pp=2&ep=1",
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

export interface FaultSignatureSpec {
  readonly code: string;
  readonly role: string;
  readonly title: string;
  readonly summary: string;
  readonly keywords: readonly string[];
  readonly route: string;
}

export const FAULT_SIGNATURE_CATALOG: readonly FaultSignatureSpec[] = [
  {
    code: "EI0002",
    role: "CASCADE",
    title: "HCCL Notify wait execute timeout（群卡假死级联）",
    summary: "次生症状：Ranks 0/1/2 等待已崩溃的 Rank 3 AllReduce 同步超时，勿盲调超时阈值",
    keywords: ["ei0002", "hccl", "notify wait", "timeout", "allreduce", "cascade", "连坐"],
    route: "/tools?tab=troubleshoot&fixture=multi-rank-hccl-rank3-fault",
  },
  {
    code: "EZ9999",
    role: "ROOT CAUSE",
    title: "Inner Error / NPU OOM during capture_model() ACLGraph",
    summary: "首错真凶：录图池击穿 1−u 余量或底层算子失败，优先回溯最早时间戳 Rank",
    keywords: ["ez9999", "oom", "aclgraph", "capture_model", "root cause", "首错", "录图"],
    route: "/tools?tab=troubleshoot&fixture=real-910b3-u090-aclgraph-oom",
  },
  {
    code: "507015",
    role: "ROOT CAUSE",
    title: "AICore Execution / Runtime Stream Sync Error",
    summary: "昇腾核执行异常或显存越界首错码，先剥离同批连坐 EI0002 再定位原始栈帧",
    keywords: ["507015", "aicore", "runtime", "stream sync", "root cause"],
    route: "/tools?tab=troubleshoot&fixture=multi-rank-hccl-rank3-fault",
  },
  {
    code: "507018",
    role: "ACLGRAPH",
    title: "ACLGraph Capture / Device Task Allocation Failed",
    summary: "静态图捕获期驱动显存不足，降低 gpu_memory_utilization 或切换 PIECEWISE 图模式",
    keywords: ["507018", "aclgraph", "capture", "memory", "piecewise"],
    route: "/tools?tab=troubleshoot&fixture=post-kv-aclgraph-oom",
  },
  {
    code: "EL0004",
    role: "RUNTIME",
    title: "ACL Runtime Device Memory Allocation Failed",
    summary: "单卡 HBM 分配失败，核查权重加载期、profile_run 激活峰值与 KV 块池水位",
    keywords: ["el0004", "acl", "runtime", "malloc", "hbm", "oom"],
    route: "/tools?tab=troubleshoot&fixture=real-910b3-u090-aclgraph-oom",
  },
  {
    code: "EI0006",
    role: "CASCADE",
    title: "HCCL Collective Wait / Socket Transport Timeout",
    summary: "集合通信等待或跨机 RoCE 建链超时，排查慢卡掉队与同组首错 Rank",
    keywords: ["ei0006", "hccl", "roce", "socket", "timeout", "cascade"],
    route: "/tools?tab=troubleshoot&fixture=pure-hccl-timeout-no-primary",
  },
  {
    code: "107030",
    role: "OOM",
    title: "NPU HBM Out of Memory Capacity",
    summary: "单卡 HBM 空间不足，检查 TP/PP 切分档位、W8A8 量化与 max_model_len 上限",
    keywords: ["107030", "oom", "hbm", "memory", "显存"],
    route: "/tools?tab=troubleshoot&fixture=real-910b3-u090-aclgraph-oom",
  },
  {
    code: "161002",
    role: "ACLNN",
    title: "ACLNN Operator Shape / Dtype Compatibility Fault",
    summary: "底层算子输入精度或形状不合法（如 310P BF16 / 非法 NZ 组合），先走 Config Doctor 核验",
    keywords: ["161002", "aclnn", "dtype", "bf16", "310p", "shape"],
    route: "/tools?tab=doctor",
  },
  {
    code: "EH9999",
    role: "HCCL",
    title: "HCCL Transport / RaSocketConnect Route Unreachable",
    summary: "跨机通信域网卡路由或 HCCL_IF_IP 配置错误导致建链中断",
    keywords: ["eh9999", "hccl", "rasocketconnect", "network", "roce"],
    route: "/tools?tab=troubleshoot&fixture=pure-hccl-timeout-no-primary",
  },
  {
    code: "KV-PREEMPT",
    role: "METRICS",
    title: "KV Cache Preemption Storm（/metrics 抢占雪崩）",
    summary: "num_preemptions_total 持续攀升触发重算风暴，收紧并发或调大 KV 块余量",
    keywords: ["kv-preempt", "preemption", "metrics", "抢占", "kv cache"],
    route: "/tools?tab=troubleshoot&fixture=metrics-kv-preemption",
  },
];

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
  const def = entry.defaultV030 ?? entry.defaultMain;
  if (def !== null && def !== undefined) {
    const raw = String(def);
    return `default ${raw.length > 14 ? `${raw.slice(0, 12)}…` : raw}`;
  }
  if (entry.statusV030 === "absent" && entry.statusMain === "supported") {
    return "main only";
  }
  if (entry.statusV030 === "retired") {
    return "retired";
  }
  return "v0.30→main";
}

function catalogEntryToQuickSearchItem(entry: QuickSearchKnobEntry): QuickSearchItem {
  const displayTitle = entry.cliFlag ?? entry.envVar ?? entry.name;
  const route = entry.knobId
    ? `/tools?tab=knobs&q=${encodeURIComponent(entry.name)}`
    : `/wiki/${entry.wikiParamPageId ?? entry.wikiPageId}`;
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
    meta: "v0.30→main",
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
    summary: "混合线性注意力 + 潜向量压缩 + 128 选 8 稀疏路由三维解构",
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
  let pendingEnterSeq: number | undefined;
  let activeQuerySeq: number | undefined;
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
    pendingEnterSeq = undefined;
  };

  const hydrateServeCmd3dAction = (trimmed: string, targetScope: QuickSearchScope, seq: number): void => {
    if (!/\bvllm\s+serve\b/i.test(trimmed) || /^vllm\s+serve$/i.test(trimmed)) return;
    if (state.items.some((item) => item.id === "action:hw3d-cmd")) return;
    const { sanitized } = sanitizeDiagnosticText(trimmed);
    void ensureBuildDeployHref().then((buildFn) => {
      if (!buildFn) return;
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
      let articleItems = wikiItems;
      if (deps.onAskAssistant && trimmed.length >= 2) {
        const askItem = buildSearchToAskItem(trimmed, deps.getBackendAvailable?.());
        articleItems =
          isConversationalAskQuery(trimmed) || articleItems.length === 0
            ? [askItem, ...articleItems]
            : [...articleItems, askItem];
      }
      return articleItems;
    }

    const actionItems = matchQuickSearchActionItems(trimmed);
    const isLiteralServeCmd = /^vllm\s+serve\s+\S/i.test(trimmed);
    const isBareErrorCodeWithoutTitleHit =
      /^(?:507015|ei0006)$/i.test(trimmed) && wikiItems[0]?.how !== "exact";
    let items: QuickSearchItem[];
    if (actionItems.length === 0) {
      items = wikiItems;
    } else if (wikiItems.length === 0 || isLiteralServeCmd || isBareErrorCodeWithoutTitleHit) {
      items = [...actionItems, ...wikiItems];
    } else {
      items = [...wikiItems, ...actionItems];
    }

    // Surface first-class structured Ascend knobs & CANN fault signatures in "all" scope
    // without duplicating already-present param pages or troubleshoot action cards.
    const existingParamNames = new Set(
      wikiItems
        .filter((w) => w.type === "param")
        .flatMap((w) => [w.id.toLowerCase(), w.title.toLowerCase().replace(/^--/, "").replace(/-/g, "_")]),
    );
    const hasTroubleshootAction = actionItems.some((a) => a.id.startsWith("action:troubleshoot-"));
    const extraFaults = hasTroubleshootAction
      ? []
      : matchFaultSignatures(trimmed, 2, { strictCodeOnly: true });
    const extraKnobs = isLiteralServeCmd
      ? []
      : matchUnifiedCatalogKnobs(trimmed, 3, { strictIdentifierOnly: true }).filter((k) => {
          const norm = k.title.toLowerCase().replace(/^--/, "").replace(/-/g, "_");
          return !existingParamNames.has(norm) && !existingParamNames.has(norm.replace(/_/g, "-"));
        });
    if (extraFaults.length > 0 || extraKnobs.length > 0) {
      items = [...items, ...extraFaults, ...extraKnobs];
    }

    if (deps.onAskAssistant && trimmed.length >= 2) {
      const askItem = buildSearchToAskItem(trimmed, deps.getBackendAvailable?.());
      if (!isLiteralServeCmd && (isConversationalAskQuery(trimmed) || items.length === 0)) {
        items = [askItem, ...items];
      } else {
        items = [...items, askItem];
      }
    }
    return items;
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
        emit({ status: "ready", items, selectedIndex: 0, error: "" });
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
      const prevSelectedId = tier0Emitted ? state.items[state.selectedIndex]?.id : undefined;
      const items = buildAsyncResultItems(trimmed, scope, hits, latestPagesMeta);
      const preservedIdx =
        prevSelectedId !== undefined ? items.findIndex((item) => item.id === prevSelectedId) : -1;
      emit({
        status: "ready",
        items,
        selectedIndex: preservedIdx >= 0 ? preservedIdx : 0,
        error: "",
      });
      if (scope !== "articles") hydrateServeCmd3dAction(trimmed, scope, seq);
      if (pendingEnterSeq === seq) {
        pendingEnterSeq = undefined;
        if (state.open && state.status === "ready" && state.items.length > 0) {
          pickItem(state.selectedIndex);
        }
      }
    } catch (error) {
      if (seq !== requestSeq || !state.open) return;
      clearPendingGrace();
      if (pendingEnterSeq === seq) pendingEnterSeq = undefined;
      if (tier0Emitted && state.status === "ready" && state.items.length > 0) {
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
    activeQuerySeq = undefined;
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
    const withScopedAskEscapeHatch = (scopedItems: QuickSearchItem[]): QuickSearchItem[] => {
      if (
        deps.onAskAssistant &&
        trimmed.length >= 2 &&
        (scopedItems.length === 0 || isConversationalAskQuery(trimmed))
      ) {
        return [buildSearchToAskItem(trimmed, deps.getBackendAvailable?.()), ...scopedItems];
      }
      return scopedItems;
    };

    if (scope === "knobs") {
      const knobItems = withScopedAskEscapeHatch(matchUnifiedCatalogKnobs(trimmed, 12));
      emit({ query: rawQuery, scope, status: "ready", items: knobItems, selectedIndex: 0, error: "" });
      return;
    }
    if (scope === "faults") {
      const faultItems = withScopedAskEscapeHatch(matchFaultSignatures(trimmed, 10));
      emit({ query: rawQuery, scope, status: "ready", items: faultItems, selectedIndex: 0, error: "" });
      return;
    }
    if (scope === "actions") {
      const actionItems = matchQuickSearchActionItems(trimmed);
      const cmdMatches = matchQuickSearchCommands(`>${trimmed}`);
      const seen = new Set(actionItems.map((x) => x.id));
      const merged = withScopedAskEscapeHatch([...actionItems, ...cmdMatches.filter((c) => !seen.has(c.id))]);
      emit({ query: rawQuery, scope, status: "ready", items: merged, selectedIndex: 0, error: "" });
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
    activeQuerySeq = undefined;
    requestSeq++;
    const trimmed = initialQuery.trim();
    deps.preloadTier0?.();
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
    activeQuerySeq = undefined;
    if (!state.open) return;
    requestSeq++;
    emit({ open: false, status: "idle", items: [], selectedIndex: 0, error: "" });
    if (restoreFocus) deps.onRestoreFocus?.();
  };

  const dispose = () => {
    clearPendingDebounce();
    clearPendingEnter();
    activeQuerySeq = undefined;
    requestSeq++;
  };

  const pickItem = (index: number) => {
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
      const prompt = item.commandAction.prompt;
      closeSearch({ restoreFocus: false });
      deps.onAskAssistant?.(prompt);
      return;
    }
    closeSearch({ restoreFocus: false });
    deps.onNavigate(item.route ?? item.id);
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
        emit({ selectedIndex: index });
      }
    },
    pickItem,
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
        emit({ selectedIndex: (state.selectedIndex + 1) % state.items.length });
        return true;
      }
      if (event.key === "ArrowUp") {
        if (state.status !== "ready" || !state.items.length) return false;
        event.preventDefault();
        emit({ selectedIndex: (state.selectedIndex - 1 + state.items.length) % state.items.length });
        return true;
      }
      if (event.key === "Enter") {
        if (pendingDebounced) {
          event.preventDefault();
          if (debounceTimer !== undefined) {
            clearTimeout(debounceTimer);
            debounceTimer = undefined;
          }
          const pending = pendingDebounced;
          pendingDebounced = undefined;
          pendingEnterSeq = pending.seq;
          void executeAsyncSearch(pending.trimmed, pending.scope, pending.seq).finally(pending.resolve);
          return true;
        }
        if (debounceMs > 0 && state.status === "loading" && activeQuerySeq === requestSeq) {
          event.preventDefault();
          pendingEnterSeq = requestSeq;
          return true;
        }
        if (state.status === "error" && state.query.trim()) {
          event.preventDefault();
          void runQuery(state.query, undefined, { immediate: true });
          return true;
        }
        if (state.status === "ready" && state.items.length > 0 && state.items[state.selectedIndex]) {
          event.preventDefault();
          pickItem(state.selectedIndex);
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
  const activeScope: QuickSearchScope = state.scope ?? "all";
  const hasReadyItems = state.status === "ready" && state.items.length > 0;
  const intentCard = state.status !== "idle" ? detectOmniboxIntent(state.query) : null;
  const isCmdMode = isOmniboxCommandQuery(state.query);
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
              className={`qs-intent-card${intentCard.kind === "troubleshoot" ? " is-fault" : ""}`}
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
                <code className="wiki-quick-search-code">&gt; doctor</code> /{" "}
                <code className="wiki-quick-search-code">&gt; calc</code> 执行全站指令，或直接粘贴启动命令 /
                报错堆栈。
              </p>
              <div className="qs-idle-presets">
                {[
                  { label: "KV Cache", q: "kv-cache" },
                  { label: "HCCL Buffer", q: "hccl" },
                  { label: "--gpu-memory-utilization", q: "--gpu-memory-utilization" },
                  { label: "> doctor", q: "> doctor" },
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
                      title: "打开知识导览星图 · 206 篇因果星象全景与上下游依赖",
                      meta: "导览星图",
                      route: "/wiki?view=graph",
                    },
                    {
                      badge: "篇章",
                      kind: "doc",
                      title: "KV Cache 显存预算：冷启动第 7 步逐项扣算",
                      meta: "v0.30→main",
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
                      badge: "KNOB",
                      kind: "knob",
                      title: "--gpu-memory-utilization · 圈定 u·M_total 预算线与 1−u 录图余量",
                      meta: "default 0.9",
                      route: "/tools?tab=knobs&q=gpu_memory_utilization",
                    },
                    {
                      badge: "EI0002",
                      kind: "fault",
                      title: "EI0002 · HCCL Notify wait execute timeout（群卡假死级联）",
                      meta: "CASCADE",
                      route: "/tools?tab=troubleshoot&fixture=multi-rank-hccl-rank3-fault",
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
                ? "未匹配到指令，可尝试 > theme、> basalt、> porcelain、> doctor、> calc、> radar、> troubleshoot。"
                : `未找到与「${sanitizeDiagnosticText(state.query.trim()).sanitized}」匹配的页面，可尝试缩写、参数名或相近术语。`}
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
  pages: readonly RegistryEntry[];
  revision: string;
  slot?: HTMLElement | null | undefined;
  onAfterNavigate?: (() => void) | undefined;
  initialOpenRequest?: QuickSearchOpenRequest | null | undefined;
}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;
  const inWorkshop = useRef(false);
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

  const [controller] = useState(() =>
    createQuickSearchController({
      debounceMs: QUICK_SEARCH_DEBOUNCE_MS,
      search: (q, opts) => retrieve(q, opts),
      searchProgressive: (q, opts) => retrieveProgressive(q, { ...opts, cancelPrevious: true }),
      preloadTier0: () => {
        void preloadSearchTier0();
      },
      getPages: () => pagesRef.current,
      onNavigate: (target) => {
        afterNavRef.current?.();
        const here = pathRef.current;
        const local = here === "/journey" || (import.meta.env.DEV && here === "/dev/water-town");
        const locate = local || inWorkshop.current;
        inWorkshop.current = false;
        if (locate) {
          const id = target.replace(/^\/wiki\//, "").split(/[?#]/, 1)[0];
          const page = id && pagesRef.current.find((p) => p.id === id || p.legacyIds?.includes(id));
          if (page) {
            navigate({ pathname: local ? here : "/journey", search: `?node=${encodeURIComponent(page.id)}` });
            return;
          }
        }
        navigate(target.startsWith("/") ? target : `/wiki/${target}`);
      },
      onAskAssistant: (prompt) => {
        const ctx = assistantRef.current;
        if (!ctx) return;
        if (ctx.backendAvailable === "offline") {
          ctx.preloadDefaultEvidence(ctx.wikiHost?.currentId);
          ctx.openEvidence();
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
  }, [controller, revision]);

  useLayoutEffect(() => {
    setHeaderSlot(slot ?? document.getElementById("reader-quick-search-slot"));
  }, [slot]);

  const openFromTrigger = (origin?: HTMLElement | null, initialQuery = "") => {
    returnFocusRef.current =
      origin ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : triggerBtnRef.current);
    controller.openSearch(initialQuery);
  };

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
  });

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
    typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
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
      <Search size={15} className="optical-narrow-icon" aria-hidden="true" />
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
            dialogRef={dialogRef}
            inputRef={inputRef}
            listRef={listRef}
            onQueryChange={(q) => void controller.setQuery(q)}
            onScopeChange={(scope) => controller.setScope(scope)}
            onSelectIndex={(idx) => controller.selectIndex(idx)}
            onPickItem={(idx) => {
              inWorkshop.current = false;
              controller.pickItem(idx);
            }}
            onPickIntent={(card) => {
              if (card.handoffLogText) {
                workbenchHandoffStore.sendToTroubleshoot({
                  logText: card.handoffLogText,
                  sourceLabel: "⌘K Omnibox",
                });
              }
              controller.closeSearch({ restoreFocus: false });
              afterNavRef.current?.();
              navigate(card.route);
            }}
            onQuickNavigate={(route) => {
              controller.closeSearch({ restoreFocus: false });
              afterNavRef.current?.();
              navigate(route);
            }}
            onRetry={() => {
              inputRef.current?.focus({ preventScroll: true });
              void controller.retry();
            }}
            onClose={() => controller.closeSearch({ restoreFocus: true })}
            onInputKeyDown={(event) => {
              const native = event.nativeEvent;
              inWorkshop.current = event.key === "Enter" && event.shiftKey && !native.isComposing;
              controller.handleKeyDown({
                key: event.key,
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
