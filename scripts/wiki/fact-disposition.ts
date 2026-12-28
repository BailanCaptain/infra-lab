import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { z } from "zod";
import { createSlugger, fragmentId, resolveLegacyAnchorTarget } from "../../src/content/wiki/anchors";
import type { FactDispositionEntry } from "../../src/content/wiki/drop";
import { EVIDENCE_MARK_RE } from "../../src/content/wiki/evidenceMarks";
import { parseVersionSlice, renderVersionSliceMarkdown } from "../../src/content/wiki/slices";
import { UNIFIED_ASCEND_CATALOG } from "../../src/sim/catalog/unifiedAscendCatalog";
import { parsePage, type WikiPage } from "./pages";
import { type Revision, splitHistory } from "./revisions";
import {
  activeWindowFactRegex,
  retiredWindowRegex,
  VERSION_REGISTRY,
  type VersionRegistry,
} from "./versions";
import { digest } from "./workflow";

export type SiblingWrite = {
  path: string;
  before: string | null;
  after: string | null;
};

export type ExtractedFactUnit = {
  text: string;
  start: number;
  end: number;
  headingPath: string[];
  rawHeadingPath?: string[];
  sectionKey: string;
  blockIndexInSection: number;
  tableHeader?: string;
  context?: string;
  kind: "prose" | "table" | "code";
  normalizedKey: string;
};

export type SectionBlockGroup = {
  sectionKey: string;
  headingPath: string[];
  rawHeadingPath: string[];
  isSourceSection: boolean;
  units: ExtractedFactUnit[];
};

export type PendingFactUnit = {
  index: number;
  fact: string;
  context?: string;
  headingPath: string[];
  rawHeadingPath?: string[];
  tableHeader?: string;
};

export type WikiLinkRef = {
  targetId: string;
  anchor?: string;
};

export type SiblingTargetPage = {
  page: WikiPage;
  active: string;
  hash: string;
};

export type SiblingSliceTarget = {
  pageId: string;
  file: string;
  raw: string;
  rendered: string;
  hash: string;
};

export type PlannedFactDispositions = {
  pageId: string;
  oldActive: string;
  nextActive: string;
  baseHash: string;
  candidateHash: string;
  units: ExtractedFactUnit[];
  deterministic: Map<number, FactDispositionEntry>;
  pendingUnits: PendingFactUnit[];
  siblings: Map<string, SiblingTargetPage>;
  siblingSlices: Map<string, SiblingSliceTarget>;
  outgoingLinks: WikiLinkRef[];
};

const ACTIVE_WINDOW_FACT_RE = activeWindowFactRegex();
const MEASURED_EVIDENCE_GUARD_RE =
  /\[M\d*\]|ascend-910b3-measured-baseline|\b910B3\b|实测基线|硬件实测|实机实测|真机实测|真机微基准|微基准|实测/i;

function strictRetiredFactRegex(reg: VersionRegistry): RegExp {
  const parts: string[] = [];
  for (const entry of reg.retired) {
    const raw = entry.versionPattern;
    // Allow `v0.23` or `0.23.0`/`0.26.0rc`, but NEVER bare 2-segment decimals like `0.23` ("利用率 0.23 正常").
    if (raw.startsWith("v?")) {
      const bare = raw.slice(2);
      const requirePatch = bare.replace(/\(\?:\\\.\\d\+\)\?/g, "\\.\\d+");
      parts.push(`v${bare}`);
      if (requirePatch !== bare) parts.push(requirePatch);
    } else {
      parts.push(raw);
    }
    for (const sha of entry.matchShas) {
      const escaped = sha.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const tailLen = Math.max(0, 40 - sha.length);
      parts.push(tailLen > 0 ? `${escaped}[0-9a-f]{0,${tailLen}}` : escaped);
    }
  }
  return new RegExp(`(?<![A-Za-z0-9_])(?:${parts.join("|")})(?![A-Za-z0-9_]|\\.\\d)`, "i");
}

const STRICT_RETIRED_FACT_RE = strictRetiredFactRegex(VERSION_REGISTRY);

/**
 * 守卫 `retired-window` 出口（Co-Audit P1-02）：
 * 1. 严禁丢弃任何实测证据（`[M]` / `910B3` / 实测基线 — 同时检查 `fact` 与 `context` 及文件路径）；
 * 2. 事实文本本身必须明确提及已退市版本（禁止仅因混合版本标题含旧版或普通小数 `0.23` 就丢弃通用/现役事实）；
 * 3. 若同一事实块同时涉及现役保留版本（如 `v0.34` / `v0.34+` / `v0.34.0` / `main`），必须改写保留现役命题，禁止整段走 `retired-window` 丢弃。
 */
export function assertRetiredWindowDroppable(
  file: string,
  pending: Pick<PendingFactUnit, "fact" | "context">,
  reg: VersionRegistry = VERSION_REGISTRY,
): void {
  const retiredRe = reg === VERSION_REGISTRY ? STRICT_RETIRED_FACT_RE : strictRetiredFactRegex(reg);
  const activeRe = reg === VERSION_REGISTRY ? ACTIVE_WINDOW_FACT_RE : activeWindowFactRegex(reg);
  const retiredLabels = reg.retired.map((r) => r.ref.replace(/^releases\//, "")).join("/");

  if (
    MEASURED_EVIDENCE_GUARD_RE.test(pending.fact) ||
    MEASURED_EVIDENCE_GUARD_RE.test(pending.context ?? "") ||
    /ascend-910b3-measured-baseline/i.test(file)
  ) {
    throw new Error(
      `旧页修订事实去向未闭合（${file}）：含硬件实测证据的事实严禁走 retired-window 丢弃：${pending.fact.slice(0, 80)}`,
    );
  }
  if (!retiredRe.test(pending.fact)) {
    throw new Error(
      `旧页修订事实去向未闭合（${file}）：非退市版本窗口（${retiredLabels}）事实或仅标题含旧版的通用/现役事实不得走 retired-window 出口：${pending.fact.slice(0, 80)}`,
    );
  }
  if (activeRe.test(pending.fact)) {
    throw new Error(
      `旧页修订事实去向未闭合（${file}）：同时提及现役保留版本与已退市版本的混合事实不得整段走 retired-window 丢弃，请改写保留现役命题：${pending.fact.slice(0, 80)}`,
    );
  }
}

const KNOWN_ENGINEERING_IDENTIFIERS: ReadonlySet<string> = (() => {
  const ids = new Set<string>([
    "max_num_seqs",
    "max_num_batched_tokens",
    "max_num_scheduled_tokens",
    "max_model_len",
    "gpu_memory_utilization",
    "block_size",
    "swap_space",
    "kv_cache_dtype",
    "tensor_parallel_size",
    "pipeline_parallel_size",
    "data_parallel_size",
    "enable_expert_parallel",
    "enable_prefix_caching",
    "enable_chunked_prefill",
    "enforce_eager",
    "kv_transfer_config",
    "additional_config",
    "compilation_config",
    "speculative_config",
    "query_start_loc",
    "slot_mapping",
    "num_computed_tokens",
    "update_from_output",
    "check_stop",
    "allocate_slots",
    "capture_model",
    "load_model",
    "determine_available_memory",
    "reshape_and_cache",
    "logits_indices",
    "discard_requests_mask",
    "long_prefill_token_threshold",
    "scheduler_reserve_full_isl",
    "prefill_schedule_interval",
    "select_moe_comm_method",
  ]);
  for (const entry of UNIFIED_ASCEND_CATALOG) {
    for (const raw of [entry.name, entry.canonicalName, ...(entry.additionalConfigPath?.split(".") ?? [])]) {
      const clean = raw?.replace(/^--/, "").replace(/-/g, "_").trim();
      if (clean && /^[a-z][a-z0-9_]*$/i.test(clean) && (clean.includes("_") || clean.length >= 8)) {
        ids.add(clean);
        ids.add(clean.toLowerCase());
      }
    }
  }
  return ids;
})();

const EVIDENCE_MARKER_ONLY_RE = /\[[SCDAIM!]\d*\](?![\w-])/;
const EVIDENCE_SKIP_NODE_TYPES = new Set(["code", "inlineCode", "link", "linkReference", "definition"]);
const markdownMathAndEvidenceParser = unified().use(remarkParse).use(remarkMath);

type MdScanNode = {
  type: string;
  value?: string;
  children?: MdScanNode[];
};

function scanMarkdownMathAndEvidence(raw: string): { label: string; match: string } | undefined {
  const tree = markdownMathAndEvidenceParser.parse(raw) as unknown as MdScanNode;
  const walk = (node: MdScanNode, insideSkipped: boolean): { label: string; match: string } | undefined => {
    if (node.type === "math") {
      const val = (node.value ?? "").trim();
      return { label: "块级公式", match: `$$${val.slice(0, 40)}$$` };
    }
    if (node.type === "inlineMath") {
      const val = (node.value ?? "").trim();
      if (val.length > 0 && /[A-Za-z\\=^_{}+\-*/<>]|[\u0370-\u03FF]/.test(val)) {
        return { label: "行内公式", match: `$${val}$` };
      }
    }
    const nextSkipped = insideSkipped || EVIDENCE_SKIP_NODE_TYPES.has(node.type);
    if (!nextSkipped && node.type === "text" && typeof node.value === "string") {
      const m = EVIDENCE_MARKER_ONLY_RE.exec(node.value);
      if (m) return { label: "来源角标", match: m[0] };
    }
    for (const child of node.children ?? []) {
      const hit = walk(child, nextSkipped);
      if (hit) return hit;
    }
    return undefined;
  };
  return walk(tree, false);
}

/**
 * `scaffolding-pruned` 不是第六个事实出口，而是「该旧单元不含独立工程命题」的非事实认定。
 * 下列确定性硬事实标记任一命中即拒绝该认定，混合段落必须回到五出口逐条核验。
 */
const HARD_FACT_MARKERS: readonly { label: string; re: RegExp; stripCodeAndLinks?: boolean }[] = [
  { label: "commit SHA", re: /(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/i },
  {
    label: "commit SHA",
    re: /(?:commit|sha|提交|固定|pin(?:ned)?|@)\s*[:：#]?\s*`?[0-9a-f]{7,40}(?![0-9a-z])/i,
  },
  { label: "URL", re: /\bhttps?:\/\/\S+/i },
  {
    label: "版本号",
    re: /\bv?\d+\.\d+\.\d+(?:[-.]?(?:rc|alpha|beta|dev|post)\d*)?\b/i,
  },
  {
    label: "软件版本",
    re: /\b(?:CANN|vLLM(?:-Ascend)?|PyTorch|torch_npu|Python|MindIE|Triton|AscendCL)\s*v?\d+\.\d+\b/i,
  },
  {
    label: "硬件型号",
    re: /\b(?:910[A-Z]\d*|310[A-Z]\d*|Atlas\s*(?:\d+[A-Z]*\s*)?A[235]|Ascend\s*(?:910|950|310)\w*|[AHB][128]00|RTX\s*\d{4})\b/i,
  },
  {
    label: "源码路径",
    re: /(?<![\w.-])[\w.-]+\.(?:py|pyi|ts|tsx|js|mjs|cc|cpp|cxx|c|h|hpp|cu|cuh|go|rs|java|sh|yaml|yml|json|toml|proto)(?!\w)/i,
  },
  {
    label: "源码路径",
    re: /\b(?:vllm_ascend|vllm|csrc|tests?|examples|benchmarks|docs|scripts|tools|src)\/[\w./-]+/,
  },
  { label: "CLI 参数", re: /(?<![\w-])--[a-z][\w-]*/i },
  {
    label: "错误码",
    re: /\b(?:[A-Z]{2,}_ERROR_[A-Z0-9_]+|EI\d{4}|EZ\d{4}|507\d{3})\b/,
  },
  {
    label: "环境变量",
    re: /\b(?:VLLM|ASCEND|HCCL|LCCL|PYTORCH_NPU|TASK_QUEUE|CANN|ATB|ACL|NPU|CUDA|NCCL|TORCH|HF|OMP)_[A-Z0-9_]+\b/,
  },
  {
    label: "源码符号",
    re: /\b[A-Z][A-Za-z0-9_]*\.(?:[a-z_][A-Za-z0-9_]*|[A-Z0-9_]{2,})\b/,
  },
  {
    label: "源码类名",
    re: /\b[A-Z][A-Za-z0-9]*(?:Scheduler|Manager|Runner|Worker|Engine|Core|Backend|Platform|Config|Communicator|Coordinator|Allocator|Connector|Sampler|Processor|Metadata|Profile|Registry|Patch|Layer|Attention|Linear|Op)\b/,
  },
  {
    label: "算子函数",
    re: /\b_?(?:npu|hccl|acl|aclnn|atb|torch_npu)_[a-z0-9_]+\b/i,
  },
  {
    label: "配置赋值",
    re: /\b[a-z][a-z0-9]*_[a-z0-9_]*\s*=\s*[^\s,，。；;）)`]+/,
  },
  { label: "块级公式", re: /\$\$[\s\S]+?\$\$/ },
  {
    label: "带单位实测数值",
    re: /(?<![\w.])\d+(?:\.\d+)?\s*(?:ms|us|μs|µs|ns|s|sec|秒|毫秒|微秒|纳秒|[KMGT]i?B|[KMGT]bps|tok(?:en)?s?\/s|[KMGT]B\/s|[GT]?FLOPS|TOPS|GHz|MHz|W|%)(?![A-Za-z])/,
  },
];

/** 返回单元中命中的第一个硬事实标记（标签与原文片段）；无命中返回 undefined。 */
export function findHardFactMarker(text: string): { label: string; match: string } | undefined {
  for (const { label, re } of HARD_FACT_MARKERS) {
    const m = re.exec(text);
    if (m) return { label, match: m[0] };
  }
  const astHit = scanMarkdownMathAndEvidence(text);
  if (astHit) return astHit;
  for (const tokenMatch of text.matchAll(/\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g)) {
    const token = tokenMatch[0];
    if (
      KNOWN_ENGINEERING_IDENTIFIERS.has(token) ||
      KNOWN_ENGINEERING_IDENTIFIERS.has(token.toLowerCase()) ||
      /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(token) ||
      (/^[a-z]/.test(token) && (token.match(/_/g)?.length ?? 0) >= 2)
    ) {
      return { label: "配置参数或源码标识符", match: token };
    }
  }
  return undefined;
}

/** 语义复核结论里除 retired-window 与 scaffolding-pruned 外都必须给出逐字 targetQuote。 */
export function factOutletNeedsQuote(outlet: FactDispositionEntry["outlet"] | undefined): boolean {
  return outlet !== "retired-window" && outlet !== "scaffolding-pruned";
}

function assertScaffoldingPrunable(
  file: string,
  pending: PendingFactUnit,
  unit: ExtractedFactUnit,
  reason: string | undefined,
  nextActive: string,
): string {
  const head = `旧页修订事实去向未闭合（${file}）：scaffolding-pruned 仅限无独立工程命题的纯教学脚手架`;
  const preview = pending.fact.slice(0, 80);
  const trimmed = reason?.trim();
  if (!trimmed) throw new Error(`${head}，必须在 reason 中说明该块为何不含独立工程命题：${preview}`);
  if (unit.kind === "code") throw new Error(`${head}，代码块不得按教学脚手架删除：${preview}`);
  if (unit.headingPath.includes("对照源码")) {
    throw new Error(`${head}，「对照源码」核验区单元不得按教学脚手架删除：${preview}`);
  }
  const protectedText = [
    ...(unit.rawHeadingPath ?? pending.rawHeadingPath ?? unit.headingPath),
    unit.tableHeader ?? pending.tableHeader,
    pending.fact,
  ]
    .filter(Boolean)
    .join("\n");
  const marker = findHardFactMarker(protectedText);
  if (marker) {
    throw new Error(`${head}，该单元含${marker.label}「${marker.match}」，须走五出口核验：${preview}`);
  }
  if (nextActive.includes(pending.fact)) {
    throw new Error(`${head}，该单元仍逐字存在于候选正文，应记为 retained：${preview}`);
  }
  return trimmed;
}

const PROMPT_RESIDUE_RE =
  /(?:给定材料中的?|本次材料中的?|根据给定材料[，,：:]?\s*|由给定材料可知[，,：:]?\s*)/g;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/;

/**
 * 归一化散文段落/列表块：先原样保护行内代码反引号片段（不压缩反引号内的字符串空白或符号），
 * 仅对非代码散文剥除证据角标、提示词残留与行内链接外壳，并保留块内行边界。
 */
export function normalizeVerbatim(raw: string): string {
  const lf = raw.replace(/\r\n/g, "\n");
  const codeSpans: string[] = [];
  const shielded = lf.replace(/(`+)([\s\S]*?)\1/g, (match) => {
    const token = `\uE000${codeSpans.length}\uE001`;
    codeSpans.push(match);
    return token;
  });
  const cleaned = shielded
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(EVIDENCE_MARK_RE, "")
    .replace(PROMPT_RESIDUE_RE, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .split("\n")
    .map((line) =>
      line
        .replace(/[ \t]+/g, " ")
        .replace(/[ \t]+([,，。！？；：:.)）\]])/g, "$1")
        .trim(),
    )
    .filter((line) => line.length > 0)
    .join("\n");
  return cleaned.replace(/\uE000(\d+)\uE001/g, (_, idx) => codeSpans[Number(idx)] ?? "");
}

function normalizeTableRow(row: string): string {
  const codeSpans: string[] = [];
  const shielded = row
    .replace(/\r\n/g, "\n")
    .trim()
    .replace(/(`+)([\s\S]*?)\1/g, (match) => {
      const token = `\uE000${codeSpans.length}\uE001`;
      codeSpans.push(match);
      return token;
    });
  return shielded
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) =>
      normalizeVerbatim(cell.replace(/\uE000(\d+)\uE001/g, (_, idx) => codeSpans[Number(idx)] ?? "")),
    )
    .join(" | ");
}

export function formatFactContext(headingPath: string[], tableHeader?: string): string | undefined {
  const parts: string[] = [];
  if (headingPath.length > 0) parts.push(headingPath.join(" > "));
  if (tableHeader) parts.push(`表头: ${tableHeader}`);
  return parts.length > 0 ? parts.join(" | ") : undefined;
}

export function extractSectionGroups(activeBody: string): SectionBlockGroup[] {
  const rawLines = activeBody.split(/(?<=\n)/);
  const headings: { level: number; text: string; rawText: string }[] = [];
  const occurrences = new Map<string, number>();
  const groups: SectionBlockGroup[] = [];

  const openGroup = (): SectionBlockGroup => {
    const headingPath = headings.map((h) => h.text);
    const rawHeadingPath = headings.map((h) => h.rawText);
    const pathId = headingPath.length > 0 ? headingPath.join("\u001f") : "__root__";
    const occ = (occurrences.get(pathId) ?? 0) + 1;
    occurrences.set(pathId, occ);
    const group: SectionBlockGroup = {
      sectionKey: `${pathId}#${occ}`,
      headingPath,
      rawHeadingPath,
      isSourceSection: headingPath.includes("对照源码"),
      units: [],
    };
    groups.push(group);
    return group;
  };

  let currentGroup = openGroup();
  let fence = "";
  let skipFence = false;
  let fenceStart = -1;
  let proseStart = -1;
  let proseEnd = -1;
  let tableStart = -1;
  let tableEnd = -1;
  let tableLines: string[] = [];

  const flushProse = () => {
    if (proseStart < 0) return;
    const slice = activeBody.slice(proseStart, proseEnd).replace(/\r?\n$/, "");
    const cleanBlock = slice.trim();
    const startRef = proseStart;
    proseStart = -1;
    proseEnd = -1;
    if (!cleanBlock) return;
    const normalizedKey = normalizeVerbatim(cleanBlock);
    if (normalizedKey.replace(/\s+/g, "").length < 2) return;
    const rel = slice.indexOf(cleanBlock);
    const exactStart = startRef + (rel >= 0 ? rel : 0);
    currentGroup.units.push({
      text: cleanBlock,
      start: exactStart,
      end: exactStart + cleanBlock.length,
      headingPath: currentGroup.headingPath,
      rawHeadingPath: currentGroup.rawHeadingPath,
      sectionKey: currentGroup.sectionKey,
      blockIndexInSection: currentGroup.units.length,
      context: formatFactContext(currentGroup.headingPath),
      kind: "prose",
      normalizedKey,
    });
  };

  const flushTable = () => {
    if (tableStart < 0) return;
    const slice = activeBody.slice(tableStart, tableEnd).replace(/\r?\n$/, "");
    const cleanTable = slice.trim();
    const lines = tableLines;
    const startRef = tableStart;
    tableStart = -1;
    tableEnd = -1;
    tableLines = [];
    if (!cleanTable || lines.length === 0) return;
    const headerRow = normalizeTableRow(lines[0]!);
    const normalizedRows = lines
      .filter((l, i) => i === 0 || !TABLE_SEP_RE.test(l))
      .map((l) => normalizeTableRow(l));
    const normalizedKey = normalizedRows.join("\n");
    if (normalizedKey.replace(/[|\s]/g, "").length < 2) return;
    const rel = slice.indexOf(cleanTable);
    const exactStart = startRef + (rel >= 0 ? rel : 0);
    currentGroup.units.push({
      text: cleanTable,
      start: exactStart,
      end: exactStart + cleanTable.length,
      headingPath: currentGroup.headingPath,
      rawHeadingPath: currentGroup.rawHeadingPath,
      sectionKey: currentGroup.sectionKey,
      blockIndexInSection: currentGroup.units.length,
      tableHeader: headerRow,
      context: formatFactContext(currentGroup.headingPath, headerRow),
      kind: "table",
      normalizedKey,
    });
  };

  const flushCode = (endOffset: number) => {
    if (fenceStart < 0) return;
    const slice = activeBody.slice(fenceStart, endOffset).replace(/\r?\n$/, "");
    const startRef = fenceStart;
    const ignored = skipFence;
    fence = "";
    skipFence = false;
    fenceStart = -1;
    if (ignored || !slice.trim()) return;
    const normalizedKey = slice.replace(/\r\n/g, "\n");
    currentGroup.units.push({
      text: slice,
      start: startRef,
      end: startRef + slice.length,
      headingPath: currentGroup.headingPath,
      rawHeadingPath: currentGroup.rawHeadingPath,
      sectionKey: currentGroup.sectionKey,
      blockIndexInSection: currentGroup.units.length,
      context: formatFactContext(currentGroup.headingPath),
      kind: "code",
      normalizedKey,
    });
  };

  let offset = 0;
  for (let idx = 0; idx < rawLines.length; idx++) {
    const rawLine = rawLines[idx]!;
    const lineStart = offset;
    offset += rawLine.length;
    const line = rawLine.replace(/\r?\n$/, "");
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);

    if (fence) {
      if (marker && marker[1]![0] === fence[0] && marker[1]!.length >= fence.length && !marker[2]!.trim()) {
        flushCode(offset);
      }
      continue;
    }

    if (marker) {
      flushProse();
      flushTable();
      fence = marker[1]!;
      fenceStart = lineStart;
      const info = marker[2]!.trim().toLowerCase();
      skipFence = info.startsWith("wiki-diagram") || info.startsWith("wiki-scene");
      continue;
    }

    const headingMatch = /^ {0,3}(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      flushProse();
      flushTable();
      const level = headingMatch[1]!.length;
      const rawText = headingMatch[2]!.trim();
      const text = rawText
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(EVIDENCE_MARK_RE, "")
        .replace(/[`*_~]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      while (headings.length > 0 && headings.at(-1)!.level >= level) headings.pop();
      headings.push({ level, text, rawText });
      currentGroup = openGroup();
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed || /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line) || /^<!--[\s\S]*-->$/.test(trimmed)) {
      flushProse();
      flushTable();
      continue;
    }

    const isPipeRow = /^\s*\|.*\|\s*$/.test(line);
    const nextLine = (rawLines[idx + 1] ?? "").replace(/\r?\n$/, "");
    if (isPipeRow && (tableStart >= 0 || TABLE_SEP_RE.test(nextLine))) {
      flushProse();
      if (tableStart < 0) tableStart = lineStart;
      tableEnd = offset;
      tableLines.push(trimmed);
      continue;
    }

    flushTable();
    if (proseStart < 0) proseStart = lineStart;
    proseEnd = offset;
  }

  if (fenceStart >= 0) flushCode(offset);
  flushProse();
  flushTable();

  return groups.filter((g) => g.headingPath.length > 0 || g.units.length > 0);
}

export function extractUnitsWithContext(activeBody: string): ExtractedFactUnit[] {
  return extractSectionGroups(activeBody).flatMap((g) => g.units);
}

function extractOutgoingWikiLinks(newPage: WikiPage, activeBody: string): WikiLinkRef[] {
  const links: WikiLinkRef[] = [];
  const mdLinkRe =
    /\[[^\]]*\]\((?:(?:\.\.?\/)?(?:concepts|params|sources)\/|#\/wiki\/)?([a-z0-9]+(?:-[a-z0-9]+)*)(?:\.md)?(?:#([^\s)]+))?\)/g;
  for (const m of activeBody.matchAll(mdLinkRe)) {
    const targetId = m[1]!;
    if (targetId === newPage.fm.id) continue;
    links.push({ targetId, anchor: m[2] ? fragmentId(m[2]) : undefined });
  }
  for (const rel of newPage.fm.relations) {
    if (rel.to !== newPage.fm.id && !links.some((l) => l.targetId === rel.to)) {
      links.push({ targetId: rel.to });
    }
  }
  return links;
}

export function sliceHeadingSection(
  activeBody: string,
  wantedSlug: string,
): { exists: boolean; text: string } {
  const slugger = createSlugger();
  const lines = activeBody.split(/\r?\n/);
  let capturing = false;
  let captureLevel = 0;
  const captured: string[] = [];
  let fence = "";

  for (const line of lines) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = "";
      if (capturing) captured.push(line);
      continue;
    }
    if (marker) {
      fence = marker;
      if (capturing) captured.push(line);
      continue;
    }
    const h = /^ {0,3}(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (h) {
      const level = h[1]!.length;
      const headingText = h[2]!
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(EVIDENCE_MARK_RE, "")
        .replace(/[`*_~]/g, "");
      const slug = slugger(headingText);
      if (capturing) {
        if (level <= captureLevel) break;
        captured.push(line);
      } else if (slug === wantedSlug) {
        capturing = true;
        captureLevel = level;
        captured.push(line);
      }
      continue;
    }
    if (capturing) captured.push(line);
  }
  return { exists: capturing, text: captured.join("\n") };
}

export function collectHeadingSlugs(activeBody: string): Set<string> {
  const slugger = createSlugger();
  const slugs = new Set<string>();
  let fence = "";
  for (const line of activeBody.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = "";
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    const h = /^ {0,3}(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (h) {
      const headingText = h[2]!
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(EVIDENCE_MARK_RE, "")
        .replace(/[`*_~]/g, "");
      slugs.add(slugger(headingText));
    }
  }
  return slugs;
}

export function resolveSectionByAnchor(
  activeBody: string,
  anchor: string,
  legacyAnchors?: Readonly<Record<string, string>>,
): { exists: boolean; text: string; resolvedSlug?: string } {
  const direct = sliceHeadingSection(activeBody, anchor);
  if (direct.exists) return { ...direct, resolvedSlug: anchor };
  const mapped = legacyAnchors && Object.hasOwn(legacyAnchors, anchor) ? legacyAnchors[anchor] : undefined;
  if (!mapped) return { exists: false, text: "" };
  const headingSlugs = collectHeadingSlugs(activeBody);
  const resolved = resolveLegacyAnchorTarget(mapped, headingSlugs);
  if (!resolved) return { exists: false, text: "" };
  const target = sliceHeadingSection(activeBody, resolved);
  return target.exists ? { ...target, resolvedSlug: resolved } : { exists: false, text: "" };
}

export function locateQuoteContext(
  activeBody: string,
  quote: string,
  precomputedUnits?: ExtractedFactUnit[],
): string | undefined {
  const idx = activeBody.indexOf(quote);
  if (idx < 0) return undefined;
  const units = precomputedUnits ?? extractUnitsWithContext(activeBody);
  const overlapping = units.find((u) => u.end > idx && u.start < idx + quote.length);
  if (overlapping) return overlapping.context;
  const headings: { level: number; text: string }[] = [];
  let fence = "";
  let offset = 0;
  for (const rawLine of activeBody.split(/(?<=\n)/)) {
    if (offset > idx) break;
    offset += rawLine.length;
    const line = rawLine.replace(/\r?\n$/, "");
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = "";
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    const h = /^ {0,3}(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (h) {
      const level = h[1]!.length;
      const text = h[2]!
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(EVIDENCE_MARK_RE, "")
        .replace(/[`*_~]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      while (headings.length > 0 && headings.at(-1)!.level >= level) headings.pop();
      headings.push({ level, text });
    }
  }
  return formatFactContext(headings.map((h) => h.text));
}

function buildSiblingPages(
  selfId: string,
  siblingWrites: SiblingWrite[] | undefined,
): Map<string, SiblingTargetPage> {
  const map = new Map<string, SiblingTargetPage>();
  for (const w of siblingWrites ?? []) {
    if (!w.after || !/^wiki\/(concepts|params|sources)\/[^/]+\.md$/.test(w.path)) continue;
    const parsed = parsePage(w.path.slice(5), w.after);
    if (!parsed.page || parsed.problems.length || parsed.page.fm.id === selfId) continue;
    const active = splitHistory(parsed.page.body).active;
    map.set(parsed.page.fm.id, { page: parsed.page, active, hash: digest(active) });
  }
  return map;
}

function buildSiblingSlices(siblingWrites: SiblingWrite[] | undefined): Map<string, SiblingSliceTarget> {
  const map = new Map<string, SiblingSliceTarget>();
  for (const w of siblingWrites ?? []) {
    const m = /^wiki\/slices\/([a-z0-9]+(?:-[a-z0-9]+)*)\.yaml$/.exec(w.path);
    if (!m || !w.after) continue;
    const pageId = m[1]!;
    try {
      const slice = parseVersionSlice(w.after, pageId);
      const rendered = renderVersionSliceMarkdown(slice, 0);
      map.set(pageId, { pageId, file: w.path.slice(5), raw: w.after, rendered, hash: digest(w.after) });
    } catch {
      /* invalid slices fail schema validation separately */
    }
  }
  return map;
}

function projectSupersedeClaims(
  oldActive: string,
  claimSpans: { claim: { old: string; replacement: string }; start: number; end: number }[],
): string {
  if (!claimSpans.length) return oldActive;
  const sorted = [...claimSpans].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.start < sorted[i - 1]!.end) return oldActive;
  }
  let out = oldActive;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const s = sorted[i]!;
    out = out.slice(0, s.start) + s.claim.replacement + out.slice(s.end);
  }
  return out;
}

export function planPageFactDispositions(
  file: string,
  oldPage: WikiPage,
  newPage: WikiPage,
  revision: Revision | undefined,
  siblingWrites?: SiblingWrite[],
): PlannedFactDispositions {
  const oldActive = splitHistory(oldPage.body).active;
  const nextActive = splitHistory(newPage.body).active;
  const baseHash = digest(oldActive);
  const candidateHash = digest(nextActive);
  const oldGroups = extractSectionGroups(oldActive);
  const units = oldGroups.flatMap((g) => g.units);
  const siblings = buildSiblingPages(oldPage.fm.id, siblingWrites);
  const siblingSlices = buildSiblingSlices(siblingWrites);
  const outgoingLinks = extractOutgoingWikiLinks(newPage, nextActive);

  for (const link of outgoingLinks) {
    if (!link.anchor) continue;
    const target = siblings.get(link.targetId);
    if (!target) continue;
    const section = resolveSectionByAnchor(target.active, link.anchor, target.page.fm.legacyAnchors);
    if (!section.exists) {
      throw new Error(
        `旧页修订事实去向未闭合（${file}）：跨页拆分链接锚点 #${link.anchor} 在同批目标页 ${link.targetId} 中不存在`,
      );
    }
  }

  const claimSpans =
    revision?.kind === "supersede"
      ? revision.claims
          .map((claim) => {
            const start = oldActive.indexOf(claim.old);
            return { claim, start, end: start >= 0 ? start + claim.old.length : -1 };
          })
          .filter((c) => c.start >= 0)
      : [];

  const projectedActive = projectSupersedeClaims(oldActive, claimSpans);
  const projectedGroups = claimSpans.length > 0 ? extractSectionGroups(projectedActive) : oldGroups;
  const candGroups = extractSectionGroups(nextActive);

  const unitGlobalIdx = new Map<ExtractedFactUnit, number>();
  for (let i = 0; i < units.length; i++) unitGlobalIdx.set(units[i]!, i);

  const deterministic = new Map<number, FactDispositionEntry>();

  for (let i = 0; i < units.length; i++) {
    const unit = units[i]!;
    const fullClaim = claimSpans.find((c) => unit.start >= c.start && unit.end <= c.end);
    if (fullClaim) {
      deterministic.set(i, {
        pageId: oldPage.fm.id,
        baseHash,
        candidateHash,
        fact: unit.text,
        ...(unit.context ? { context: unit.context } : {}),
        outlet: "superseded",
        verification: "supersede-claim",
        claimOld: fullClaim.claim.old,
      });
      continue;
    }

    let remainderText = unit.text;
    let partialClaimOld: string | undefined;
    for (const c of claimSpans) {
      if (c.start < unit.end && c.end > unit.start) {
        const sub = oldActive.slice(Math.max(unit.start, c.start), Math.min(unit.end, c.end));
        if (sub) {
          remainderText = remainderText.replace(sub, " ");
          partialClaimOld ??= c.claim.old;
        }
      }
    }
    if (partialClaimOld && unit.kind !== "code") {
      const remainderNorm = normalizeVerbatim(remainderText);
      if (remainderNorm.replace(/[|\s]/g, "").length < 2) {
        deterministic.set(i, {
          pageId: oldPage.fm.id,
          baseHash,
          candidateHash,
          fact: unit.text,
          ...(unit.context ? { context: unit.context } : {}),
          outlet: "superseded",
          verification: "supersede-claim",
          claimOld: partialClaimOld,
        });
      }
    }
  }

  let lastMatchedCandGroupIdx = -1;
  for (const oldGroup of oldGroups) {
    const candGroupIdx = candGroups.findIndex((cg) => cg.sectionKey === oldGroup.sectionKey);
    if (candGroupIdx <= lastMatchedCandGroupIdx) continue;
    const candGroup = candGroups[candGroupIdx]!;
    const projGroup = projectedGroups.find((pg) => pg.sectionKey === oldGroup.sectionKey);
    if (!projGroup || projGroup.units.length !== oldGroup.units.length) continue;

    if (!oldGroup.isSourceSection) {
      const exactSectionMatch =
        projGroup.units.length === candGroup.units.length &&
        projGroup.units.every(
          (pu, k) =>
            pu.kind === candGroup.units[k]!.kind && pu.normalizedKey === candGroup.units[k]!.normalizedKey,
        );
      if (!exactSectionMatch) continue;
      lastMatchedCandGroupIdx = candGroupIdx;
      for (const u of oldGroup.units) {
        const gIdx = unitGlobalIdx.get(u)!;
        if (deterministic.has(gIdx)) continue;
        deterministic.set(gIdx, {
          pageId: oldPage.fm.id,
          baseHash,
          candidateHash,
          fact: u.text,
          ...(u.context ? { context: u.context } : {}),
          outlet: "retained",
          verification: "verbatim",
        });
      }
    } else {
      let matchedAny = oldGroup.units.length === 0;
      for (let k = 0; k < projGroup.units.length && k < candGroup.units.length; k++) {
        const pu = projGroup.units[k]!;
        const cu = candGroup.units[k]!;
        if (pu.kind !== cu.kind || pu.normalizedKey !== cu.normalizedKey) break;
        matchedAny = true;
        const u = oldGroup.units[k]!;
        const gIdx = unitGlobalIdx.get(u)!;
        if (deterministic.has(gIdx)) continue;
        deterministic.set(gIdx, {
          pageId: oldPage.fm.id,
          baseHash,
          candidateHash,
          fact: u.text,
          ...(u.context ? { context: u.context } : {}),
          outlet: "retained",
          verification: "verbatim",
        });
      }
      if (matchedAny) lastMatchedCandGroupIdx = candGroupIdx;
    }
  }

  const pendingUnits: PendingFactUnit[] = [];
  for (let i = 0; i < units.length; i++) {
    if (deterministic.has(i)) continue;
    const unit = units[i]!;
    pendingUnits.push({
      index: i,
      fact: unit.text,
      ...(unit.context ? { context: unit.context } : {}),
      headingPath: unit.headingPath,
      ...(unit.rawHeadingPath ? { rawHeadingPath: unit.rawHeadingPath } : {}),
      ...(unit.tableHeader ? { tableHeader: unit.tableHeader } : {}),
    });
  }

  return {
    pageId: oldPage.fm.id,
    oldActive,
    nextActive,
    baseHash,
    candidateHash,
    units,
    deterministic,
    pendingUnits,
    siblings,
    siblingSlices,
    outgoingLinks,
  };
}

export function verifyFactDispositions(
  file: string,
  oldPage: WikiPage,
  newPage: WikiPage,
  revision: Revision,
  siblingWrites?: SiblingWrite[],
  sealedEntries?: FactDispositionEntry[],
): FactDispositionEntry[] {
  const plan = planPageFactDispositions(file, oldPage, newPage, revision, siblingWrites);
  if (!plan.units.length) return [];

  const provided = (
    sealedEntries ??
    (revision.kind === "editorial" || revision.kind === "supersede"
      ? revision.factDispositions
      : undefined) ??
    []
  ).filter((e) => e.pageId === plan.pageId);

  for (const entry of provided) {
    if (entry.baseHash !== plan.baseHash || entry.candidateHash !== plan.candidateHash) {
      throw new Error(`旧页修订事实去向未闭合（${file}）：回执候选 hash 已过期或不匹配`);
    }
  }

  const targetUnits = extractUnitsWithContext(plan.nextActive);
  const resolved = new Map<number, FactDispositionEntry>(plan.deterministic);
  const unresolved: string[] = [];

  for (const pending of plan.pendingUnits) {
    const exactMatches = provided.filter(
      (e) =>
        e.verification === "semantic-check" &&
        e.fact === pending.fact &&
        (e.context !== undefined ? e.context === pending.context : true),
    );
    const preferred =
      exactMatches.find((e) => e.context === pending.context) ??
      (exactMatches.length === 1 && plan.pendingUnits.filter((p) => p.fact === pending.fact).length === 1
        ? exactMatches[0]
        : undefined);

    if (preferred?.outlet === "scaffolding-pruned") {
      const reason = assertScaffoldingPrunable(
        file,
        pending,
        plan.units[pending.index]!,
        preferred.reason,
        plan.nextActive,
      );
      resolved.set(pending.index, {
        pageId: plan.pageId,
        baseHash: plan.baseHash,
        candidateHash: plan.candidateHash,
        fact: pending.fact,
        ...(pending.context ? { context: pending.context } : {}),
        outlet: "scaffolding-pruned",
        verification: "semantic-check",
        reason,
        ...(preferred.checkId ? { checkId: preferred.checkId } : {}),
      });
      continue;
    }

    if (!preferred || !preferred.reason?.trim()) {
      unresolved.push(pending.fact);
      continue;
    }

    if (preferred.outlet === "retired-window") {
      assertRetiredWindowDroppable(file, pending);
      resolved.set(pending.index, {
        pageId: plan.pageId,
        baseHash: plan.baseHash,
        candidateHash: plan.candidateHash,
        fact: pending.fact,
        ...(pending.context ? { context: pending.context } : {}),
        outlet: "retired-window",
        verification: "semantic-check",
        reason: preferred.reason.trim(),
        ...(preferred.checkId ? { checkId: preferred.checkId } : {}),
      });
      continue;
    }

    if (!preferred.targetQuote?.trim()) {
      unresolved.push(pending.fact);
      continue;
    }

    if (preferred.outlet === "moved-to-slice") {
      const sliceTarget = plan.siblingSlices.get(plan.pageId);
      if (!sliceTarget) {
        throw new Error(
          `旧页修订事实去向未闭合（${file}）：moved-to-slice 出口要求同批写入 wiki/slices/${plan.pageId}.yaml`,
        );
      }
      if (preferred.targetCandidateHash && preferred.targetCandidateHash !== sliceTarget.hash) {
        throw new Error(`旧页修订事实去向未闭合（${file}）：目标切片 ${sliceTarget.file} 候选 hash 不匹配`);
      }
      if (
        !sliceTarget.raw.includes(preferred.targetQuote) &&
        !sliceTarget.rendered.includes(preferred.targetQuote)
      ) {
        throw new Error(`旧页修订事实去向未闭合（${file}）：目标切片 ${sliceTarget.file} 不包含回执引文`);
      }
      resolved.set(pending.index, {
        pageId: plan.pageId,
        baseHash: plan.baseHash,
        candidateHash: plan.candidateHash,
        fact: pending.fact,
        ...(pending.context ? { context: pending.context } : {}),
        outlet: "moved-to-slice",
        verification: "semantic-check",
        targetPage: plan.pageId,
        targetAnchor: preferred.targetAnchor ?? "版本差异",
        targetCandidateHash: sliceTarget.hash,
        targetQuote: preferred.targetQuote,
        reason: preferred.reason.trim(),
        ...(preferred.checkId ? { checkId: preferred.checkId } : {}),
      });
      continue;
    }

    if (preferred.outlet === "retained") {
      if (!plan.nextActive.includes(preferred.targetQuote)) {
        throw new Error(`旧页修订事实去向未闭合（${file}）：回执引文不存在于候选正文`);
      }
      const actualTargetCtx = locateQuoteContext(plan.nextActive, preferred.targetQuote, targetUnits);
      if (preferred.targetContext !== undefined && preferred.targetContext !== actualTargetCtx) {
        throw new Error(`旧页修订事实去向未闭合（${file}）：回执目标上下文与候选正文不一致`);
      }
      resolved.set(pending.index, {
        pageId: plan.pageId,
        baseHash: plan.baseHash,
        candidateHash: plan.candidateHash,
        fact: pending.fact,
        ...(pending.context ? { context: pending.context } : {}),
        outlet: "retained",
        verification: "semantic-check",
        targetQuote: preferred.targetQuote,
        ...(actualTargetCtx ? { targetContext: actualTargetCtx } : {}),
        reason: preferred.reason.trim(),
        ...(preferred.checkId ? { checkId: preferred.checkId } : {}),
      });
      continue;
    }

    if (preferred.outlet === "migrated") {
      if (!preferred.targetPage || !preferred.targetAnchor) {
        throw new Error(`旧页修订事实去向未闭合（${file}）：跨页迁移回执缺少 targetPage 或 targetAnchor`);
      }
      const target = plan.siblings.get(preferred.targetPage);
      if (!target) {
        throw new Error(
          `旧页修订事实去向未闭合（${file}）：跨页承接目标页 ${preferred.targetPage} 不在同批写入中`,
        );
      }
      if (preferred.targetCandidateHash !== target.hash) {
        throw new Error(
          `旧页修订事实去向未闭合（${file}）：跨页承接目标页 ${preferred.targetPage} 候选 hash 不匹配`,
        );
      }
      const wantedSlug = fragmentId(preferred.targetAnchor);
      const section = resolveSectionByAnchor(target.active, wantedSlug, target.page.fm.legacyAnchors);
      const canonicalWanted = section.resolvedSlug ?? wantedSlug;
      const hasOutgoingLink = plan.outgoingLinks.some((l) => {
        if (l.targetId !== preferred.targetPage) return false;
        if (!l.anchor) return true;
        if (l.anchor === wantedSlug || l.anchor === canonicalWanted) return true;
        const linkResolved = resolveSectionByAnchor(
          target.active,
          l.anchor,
          target.page.fm.legacyAnchors,
        ).resolvedSlug;
        return Boolean(linkResolved && linkResolved === canonicalWanted);
      });
      if (!hasOutgoingLink) {
        throw new Error(
          `旧页修订事实去向未闭合（${file}）：旧页缺少指向同批目标页 ${preferred.targetPage}#${wantedSlug} 的有效链接`,
        );
      }
      if (!section.exists || !section.text.includes(preferred.targetQuote)) {
        throw new Error(
          `旧页修订事实去向未闭合（${file}）：目标页 ${preferred.targetPage}#${wantedSlug} 章节不存在或不包含回执引文`,
        );
      }
      const targetCtx = locateQuoteContext(target.active, preferred.targetQuote);
      resolved.set(pending.index, {
        pageId: plan.pageId,
        baseHash: plan.baseHash,
        candidateHash: plan.candidateHash,
        fact: pending.fact,
        ...(pending.context ? { context: pending.context } : {}),
        outlet: "migrated",
        verification: "semantic-check",
        targetPage: preferred.targetPage,
        targetAnchor: preferred.targetAnchor,
        targetCandidateHash: target.hash,
        targetQuote: preferred.targetQuote,
        ...(targetCtx ? { targetContext: targetCtx } : {}),
        reason: preferred.reason.trim(),
        ...(preferred.checkId ? { checkId: preferred.checkId } : {}),
      });
      continue;
    }

    unresolved.push(pending.fact);
  }

  if (unresolved.length > 0) {
    throw new Error(
      `旧页修订事实去向未闭合（${file}）：以下事实或限定条件既未逐字保留且未获独立语义复核回执，也未由 supersede.claims 声明替代或迁入同批带有效锚点的关联新页：${unresolved.slice(0, 3).join(" ｜ ")}`,
    );
  }

  return plan.units.map((_, idx) => resolved.get(idx)!);
}

export function collectPageFactDispositions(
  file: string,
  before: string,
  after: string,
  revision: Revision | undefined,
  siblingWrites?: SiblingWrite[],
  sealedEntries?: FactDispositionEntry[],
): FactDispositionEntry[] {
  const oldParsed = parsePage(file, before);
  const newParsed = parsePage(file, after);
  if (!oldParsed.page || !newParsed.page) return [];
  if (revision && (revision.kind === "editorial" || revision.kind === "supersede")) {
    return verifyFactDispositions(
      file,
      oldParsed.page,
      newParsed.page,
      revision,
      siblingWrites,
      sealedEntries,
    );
  }
  const oldActive = splitHistory(oldParsed.page.body).active;
  const nextActive = splitHistory(newParsed.page.body).active;
  const baseHash = digest(oldActive);
  const candidateHash = digest(nextActive);
  const units = extractUnitsWithContext(oldActive);
  return units.map((u) => ({
    pageId: oldParsed.page!.fm.id,
    baseHash,
    candidateHash,
    fact: u.text,
    ...(u.context ? { context: u.context } : {}),
    outlet: "retained" as const,
    verification: "verbatim" as const,
  }));
}

export const factDispositionVerdictItemSchema = z
  .object({
    index: z.number().int().nonnegative(),
    preserved: z.boolean(),
    outlet: z
      .enum(["retained", "migrated", "moved-to-slice", "retired-window", "scaffolding-pruned"])
      .optional(),
    targetQuote: z.string().min(1).optional(),
    targetPage: z.string().min(1).optional(),
    targetAnchor: z.string().min(1).optional(),
    reason: z.string().min(1).max(2000),
  })
  .strict();

export type FactDispositionVerdictItem = z.infer<typeof factDispositionVerdictItemSchema>;

/**
 * 校验语义复核结论与 pendingUnits 的严格 1:1 双射覆盖（禁止重复、缺失或未知 index），
 * 并按出口字段契约封装为待 verifyFactDispositions 二次核验的回执条目。
 */
export function sealSemanticFactVerdicts(
  file: string,
  plan: PlannedFactDispositions,
  verdicts: readonly FactDispositionVerdictItem[],
  checkId?: string,
): { sealed: FactDispositionEntry[]; failures: string[] } {
  const failures: string[] = [];
  const sealed: FactDispositionEntry[] = [];
  const pendingByIndex = new Map(plan.pendingUnits.map((p) => [p.index, p]));
  const verdictByIndex = new Map<number, FactDispositionVerdictItem>();
  const duplicateIndices = new Set<number>();

  for (const v of verdicts) {
    if (!pendingByIndex.has(v.index)) {
      failures.push(`复核结果包含未知 index=${v.index}`);
      continue;
    }
    if (verdictByIndex.has(v.index)) {
      duplicateIndices.add(v.index);
      continue;
    }
    verdictByIndex.set(v.index, v);
  }

  for (const pending of plan.pendingUnits) {
    if (duplicateIndices.has(pending.index)) {
      failures.push(`${pending.fact}（复核结果存在重复 index=${pending.index}，拒绝采信）`);
      continue;
    }
    const v = verdictByIndex.get(pending.index);
    const trimmedReason = v?.reason?.trim();
    const needsQuote = factOutletNeedsQuote(v?.outlet);
    if (!v?.preserved || !v.outlet || !trimmedReason || (needsQuote && !v.targetQuote?.trim())) {
      failures.push(`${pending.fact}（${trimmedReason ?? "未提供复核结论或缺少引文"}）`);
      continue;
    }
    if (v.outlet === "migrated" && (!v.targetPage?.trim() || !v.targetAnchor?.trim())) {
      failures.push(`${pending.fact}（migrated 复核缺少 targetPage 或 targetAnchor）`);
      continue;
    }
    if (v.outlet === "scaffolding-pruned") {
      try {
        assertScaffoldingPrunable(file, pending, plan.units[pending.index]!, trimmedReason, plan.nextActive);
      } catch (error) {
        failures.push((error as Error).message);
        continue;
      }
      sealed.push({
        pageId: plan.pageId,
        baseHash: plan.baseHash,
        candidateHash: plan.candidateHash,
        fact: pending.fact,
        ...(pending.context ? { context: pending.context } : {}),
        outlet: "scaffolding-pruned",
        verification: "semantic-check",
        reason: trimmedReason,
        ...(checkId ? { checkId } : {}),
      });
      continue;
    }
    const targetHash =
      v.outlet === "migrated" && v.targetPage
        ? plan.siblings.get(v.targetPage)?.hash
        : v.outlet === "moved-to-slice"
          ? plan.siblingSlices.get(plan.pageId)?.hash
          : undefined;
    sealed.push({
      pageId: plan.pageId,
      baseHash: plan.baseHash,
      candidateHash: plan.candidateHash,
      fact: pending.fact,
      ...(pending.context ? { context: pending.context } : {}),
      outlet: v.outlet,
      verification: "semantic-check",
      ...(v.targetQuote ? { targetQuote: v.targetQuote } : {}),
      ...(v.targetPage ? { targetPage: v.targetPage } : {}),
      ...(v.targetAnchor ? { targetAnchor: v.targetAnchor } : {}),
      ...(targetHash ? { targetCandidateHash: targetHash } : {}),
      reason: trimmedReason,
      ...(checkId ? { checkId } : {}),
    });
  }

  return { sealed, failures };
}

export const FACT_DISPOSITION_CHECK_RULES =
  '只返回严格 JSON。你是独立的旧页事实去向语义复核器（五出口守恒），逐条核对 pendingFacts 中的完整语义块（连同其标题链 headingPath、表头 tableHeader、代码块注释与空白及行序）是否在候选页面、同批外部切片（wiki/slices/<id>.yaml）或同批关联目标页指定章节中等价保留。任何条件反转、否定丢失、单位删减、版本/数值错位、主客体颠倒、块间上下文错配、代码语句重排、字符串空白篡改、注释条件删除、或移入反面/错误章节都必须判 preserved=false。等价改写或合法拆表保留时设 preserved=true、outlet="retained" 并给出候选正文中逐字存在的 targetQuote；合法跨页迁入同批 siblingTargets 且旧页带锚点链接时设 preserved=true、outlet="migrated" 并填写 targetPage、targetAnchor 与目标章节逐字存在的 targetQuote；四版本对照表或版本专有锚点迁入同批 wiki/slices/<pageId>.yaml 时设 preserved=true、outlet="moved-to-slice" 并给出切片中逐字存在的 targetQuote；仅当该事实明确属于已退市的旧版本窗口（v0.23.0 / v0.26.0rc / v0.30.0rc2）且新四版窗口已不再覆盖时，才允许设 preserved=true、outlet="retired-window" 并写明退市原因（不得用 retired-window 丢弃现役 v0.30.0/v0.32.0rc/v0.34.0/main 或通用原理事实）。纯教学载体不属于工程事实：仅当某块整体只是未绑定交互场景/图表/跨页推演的虚构教学输入、被更优算例覆盖的旧演练、退役隐喻、重复释义、图表复述或过渡套话，且候选正文已删除它时，才允许设 preserved=true、outlet="scaffolding-pruned"（无需 targetQuote），reason 必须写明该块为何不含独立工程命题。凡含 commit SHA、源码路径、CLI 参数、环境变量、来源角标、带单位实测数值，或任何源码行为、版本/硬件边界、真实模型配置、公式推导、反例、排障判据、证据限制的块（包括教学句与工程命题混写的段落）一律不得设 scaffolding-pruned，必须把其中的工程命题按上述出口逐条核对，无法闭环即判 preserved=false；superseded 只来自带证据的 supersede.claims，严禁用于处理教学载体。';
