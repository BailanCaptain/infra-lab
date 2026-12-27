/**
 * Pure zero-heavy-dependency BM25F + lexical/graph retrieval engine shared by:
 * - Browser Web Worker (`search.worker.ts`) & tiered index (`tiered-index.ts`)
 * - Node CLI (`pnpm wiki:find`), MCP (`pnpm wiki:mcp`), and server (`retrieve.ts`)
 *
 * Strictly forbids runtime imports of `zod`, `yaml`, `unified`, `remark-*`, or `schema.ts`.
 */

import { type CorpusDocument, errorFragments, retrieveCorpus } from "./corpus-retrieve";
import { FAULT_SIGNATURE_CATALOG } from "./fault-signatures";
import { pageDisplayTitle } from "./param-display";
import { buildAdjacency } from "./relations";
import type { PageType, ReaderSearchIndex, Relation } from "./schema";
import type { VersionSlice } from "./slices";

export interface PageIndex {
  id: string;
  type?: PageType | undefined;
  file?: string | undefined;
  legacyIds?: readonly string[] | undefined;
  title: string;
  displayTitle?: string | undefined;
  aliases: string[];
  summary: string;
  chapters: string[];
  evidence: string;
  relations?: Relation[];
  /** 仅兼容旧页，新页统一使用 relations */
  related?: string[];
  /** 正文原文，用于关键词匹配 */
  text: string;
  /** 可选外部版本切片；若传入且 text 尚未预合成，则由 buildIndex 统一合成进正文倒排 */
  versionSlice?: VersionSlice | null | undefined;
}

export interface Hit {
  id: string;
  title: string;
  summary: string;
  evidence: string;
  score: number;
  /** 命中方式，供上层决定要不要继续追问 */
  how: "exact" | "fuzzy" | "keyword" | "related" | "corpus-exact";
  url?: string;
  excerpt?: string;
  qualification?: string;
  /** Deterministic community provenance; never upgrades its claims to Wiki evidence. */
  provenance?: string;
  /** how 为 related 时，说明是从哪一页牵出来的 */
  via?: string;
}

export interface RetrieveOptions {
  corpus?: CorpusDocument[];
  limit?: number;
  /**
   * 图扩展（AC12）：直接命中之后，按声明关系及派生入边返回二级候选。
   * 只走一跳——两跳之后相关性衰减很快，而 70 条边、64% 密度的图两跳几乎等于全库。
   */
  expand?: boolean;
  /** 扩展候选上限，默认与直接候选 limit 相同 */
  expansionLimit?: number;
}

/** 字段序：0 = 标题（id + title + aliases）、1 = 摘要、2 = 正文 */
export type FieldTf = [number, number, number];

/** 一页的名称词表：词 → 该页内最高字段权重（id/title/displayTitle 首词 1.0、其余 0.58；alias 首词 0.72、其余 0.40）。 */
export interface PageNameTokens {
  page: PageIndex;
  tokens: Map<string, number>;
  /** 每个名称（id / title / displayTitle / alias）去全部分隔符后的形式，单复合标识符过滤据此识别等价名称 */
  squashedNames: Set<string>;
}

export interface Index {
  pages: PageIndex[];
  /** 归一化后的 id / title / alias → 页 */
  exact: Map<string, PageIndex>;
  /**
   * 名称词首匹配用的内存词表（只来自页面元数据，构建索引与序列化还原两端由同一函数生成，
   * 不进入倒排 JSON），保证 `buildIndex` 与 `deserializeSearchIndex` / `tiered-index` 结果一致。
   */
  nameTokens: PageNameTokens[];
  /** 去掉全部分隔符的形式 → 页，用于宽松匹配 */
  squashed: Map<string, PageIndex>;
  byId: Map<string, PageIndex>;
  adjacency: Map<string, string[]>;
  /** BM25 倒排表：词 → 页 id → 各字段词频 */
  postings: Map<string, Map<string, FieldTf>>;
  /** 可选全字段真实文档频率表（Tier-0 预存，供分片未加载时精确校准 DF 与短词阈值） */
  docFreq?: Map<string, number> | undefined;
  /** 页 id → 各字段词数；avgLen 是全库均值，做长度归一 */
  fieldLen: Map<string, FieldTf>;
  avgLen: FieldTf;
}

export type SearchIndex = Index;

/** 统一源码/终端/文档里混用的不换行连字符（U+2010..U+2015）与短横线为标准 ASCII `-`。 */
const DASH_RE = /[\u2010-\u2015]/g;
const UNICODE_NORM_RE = /[\u200B-\u200D\uFEFF\u3000\uFF01-\uFF5E]/g;
const HEX_LITERAL_LEADING_ZERO_RE = /0x0+([0-9a-f]+)/g;

function hasHighCodeUnit(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) >= 0x2000) return true;
  }
  return false;
}

const normDashes = (s: string) => (hasHighCodeUnit(s) ? s.replace(DASH_RE, "-") : s);
const normalizeHexLiterals = (s: string) =>
  s.includes("0x0") ? s.replace(HEX_LITERAL_LEADING_ZERO_RE, "0x$1") : s;

/** Unicode 归一：剥离零宽格式字符并将全角 ASCII/标点（ＴＰ、０-９、：、（ ）等）与全角空格转为标准半角 ASCII，确保精确标题查找与查询侧口径一致。 */
const normQueryUnicode = (s: string) => {
  if (!hasHighCodeUnit(s)) return s;
  return s.replace(UNICODE_NORM_RE, (ch) => {
    const code = ch.charCodeAt(0);
    if (code === 0x3000) return " ";
    if (code >= 0xff01 && code <= 0xff5e) return String.fromCharCode(code - 0xfee0);
    return "";
  });
};

const norm = (s: string) => normalizeHexLiterals(normDashes(normQueryUnicode(s)).trim().toLowerCase());

/** 识别单个标识符查询时额外统一的横线（含减号 U+2212、小横线 U+FE63、全角 U+FF0D）；只用于查询侧判定，不改变分词。 */
const normIdentifierDashes = (s: string) =>
  normQueryUnicode(s).replace(/[\u2010-\u2015\u2212\uFE63\uFF0D]/g, "-");

/**
 * 满库都有的平台短词：永不获得名称或词首前缀奖励，只按普通 BM25 计分，
 * 防止「NPU out of memory…」一类长句、异常堆栈或文件名被短名称劫持。
 */
const GENERIC_SHORT_NAMES = new Set(["npu", "llm", "api", "get", "max", "num"]);

const SQUASH_SEP_RE = /[\s_\-.]/g;
const squashNorm = (k: string) => k.replace(SQUASH_SEP_RE, "");
const squash = (s: string) => squashNorm(norm(s));

/** 宽松匹配的最短长度，太短会把一堆页都命中 */
const MIN_FUZZY = 4;
const PURE_HEX_WITH_DIGIT_RE = /^(?:0x)?[0-9a-f]+$/;
const CODE_TOKEN_RE = /0x[0-9a-f]+|\d+(?:[a-f]+(?=$|[^a-z]))?/g;

/**
 * 常见 CLI / JSON 配置命名空间前缀（去分隔符形式）：剥离后再做 75% 公共前缀比较，
 * 避免 `--additional-config.enable_graph` 因 22 字符共享前缀 `additionalconfigenable`
 * 误命中毫不相干的 `enable-force-eplb`（P2-6）。
 */
const SQUASHED_NAMESPACE_PREFIXES = [
  "additionalconfig",
  "ascendschedulerconfig",
  "compilationconfig",
  "kvtransferconfig",
  "speculativeconfig",
  "parallelconfig",
  "vllmascend",
] as const;

function stripSquashedNamespacePrefix(value: string): string {
  for (const prefix of SQUASHED_NAMESPACE_PREFIXES) {
    if (value.startsWith(prefix) && value.length >= prefix.length + MIN_FUZZY) {
      return value.slice(prefix.length);
    }
  }
  return value;
}

const SQUASHED_SHARED_ACTION_VERBS = ["enable", "disable"] as const;

function sameish(a: string, b: string): boolean {
  const rawA = normalizeHexLiterals(a);
  const rawB = normalizeHexLiterals(b);
  let na = stripSquashedNamespacePrefix(rawA);
  let nb = stripSquashedNamespacePrefix(rawB);
  const hasDigit = /\d/.test(na) || /\d/.test(nb);
  if (hasDigit) {
    if (
      (PURE_HEX_WITH_DIGIT_RE.test(na) && /\d/.test(na)) ||
      (PURE_HEX_WITH_DIGIT_RE.test(nb) && /\d/.test(nb))
    ) {
      return na === nb;
    }
    const da = na.match(CODE_TOKEN_RE)?.join("\0") ?? "";
    const db = nb.match(CODE_TOKEN_RE)?.join("\0") ?? "";
    if (da !== db) return false;
  }
  if (na === nb && (na.length >= MIN_FUZZY || (na.length >= 3 && /0x[0-9a-f]+/.test(na)))) {
    return true;
  }
  for (const verb of SQUASHED_SHARED_ACTION_VERBS) {
    if (na.startsWith(verb) && nb.startsWith(verb) && na.length > verb.length && nb.length > verb.length) {
      na = na.slice(verb.length);
      nb = nb.slice(verb.length);
      break;
    }
  }
  let i = 0;
  while (i < na.length && i < nb.length && na[i] === nb[i]) i++;
  return i >= MIN_FUZZY && i >= Math.min(na.length, nb.length) * 0.75;
}

export function buildLookupMaps(pages: PageIndex[]) {
  const exact = new Map<string, PageIndex>();
  const squashed = new Map<string, PageIndex>();
  const registerNormKey = (k: string, page: PageIndex) => {
    if (!k) return;
    if (!exact.has(k)) exact.set(k, page);
    const s = squashNorm(k);
    if (s && !squashed.has(s)) squashed.set(s, page);
  };
  const registerKey = (key: string, page: PageIndex) => {
    registerNormKey(norm(key), page);
  };
  const normAliasesByPage: string[][] = new Array(pages.length);
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]!;
    registerKey(p.id, p);
    if (p.legacyIds) {
      for (const lid of p.legacyIds) registerKey(lid, p);
    }
    if (p.displayTitle) registerKey(p.displayTitle, p);
    registerKey(p.title, p);
    const aliases = p.aliases;
    const normed = new Array<string>(aliases.length);
    for (let j = 0; j < aliases.length; j++) normed[j] = norm(aliases[j]!);
    normAliasesByPage[i] = normed;
  }
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]!;
    const idSegs = normDashes(p.id).toLowerCase().split(/[-_]+/).filter(Boolean);
    const idInitials = idSegs.length >= 2 ? idSegs.map((s) => s[0]).join("") : "";
    const suffixInitials =
      idSegs.length >= 3
        ? idSegs
            .slice(1)
            .map((s) => s[0])
            .join("")
        : "";
    const normed = normAliasesByPage[i]!;
    for (let j = 0; j < normed.length; j++) {
      const k = normed[j]!;
      if (k && (k === idInitials || k === suffixInitials || (idSegs.length === 2 && k === idSegs[0]))) {
        registerNormKey(k, p);
      }
    }
  }
  const byId = new Map<string, PageIndex>();
  const nameTokens: PageNameTokens[] = new Array(pages.length);
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]!;
    byId.set(p.id, p);
    const normed = normAliasesByPage[i]!;
    for (let j = 0; j < normed.length; j++) {
      registerNormKey(normed[j]!, p);
    }
    if (p.file) {
      const kFile = norm(p.file);
      if (kFile && !exact.has(kFile)) exact.set(kFile, p);
      const slash = p.file.lastIndexOf("/");
      if (slash >= 0 && slash + 1 < p.file.length) {
        const kBase = norm(p.file.slice(slash + 1));
        if (kBase && !exact.has(kBase)) exact.set(kBase, p);
      }
    }
    nameTokens[i] = buildPageNameTokens(p);
  }
  return {
    exact,
    squashed,
    nameTokens,
    byId,
    adjacency: buildAdjacency(pages),
  };
}

const PRIMARY_LEAD_WEIGHT = 1;
const PRIMARY_REST_WEIGHT = 0.58;
const ALIAS_LEAD_WEIGHT = 0.72;
const ALIAS_REST_WEIGHT = 0.4;

function buildPageNameTokens(page: PageIndex): PageNameTokens {
  const tokens = new Map<string, number>();
  const squashedNames = new Set<string>();
  const put = (token: string, weight: number) => {
    if (weight > (tokens.get(token) ?? 0)) tokens.set(token, weight);
  };
  const collect = (value: string, lead: number, rest: number) => {
    const s = squash(value);
    if (s) squashedNames.add(s);
    let segIdx = 0;
    for (const chunk of normDashes(value).match(/[A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)*/g) ?? []) {
      const segments = chunk.split(/[-_.]/);
      if (segments.length >= 2) put(segments.join("").toLowerCase(), segIdx === 0 ? lead : rest);
      for (const seg of segments) {
        splitAsciiSegment(seg).forEach((token, k) => {
          put(token, segIdx === 0 && k === 0 ? lead : rest);
        });
        segIdx++;
      }
    }
  };
  for (const value of [page.id, page.title, ...(page.displayTitle ? [page.displayTitle] : [])]) {
    collect(value, PRIMARY_LEAD_WEIGHT, PRIMARY_REST_WEIGHT);
  }
  for (const alias of page.aliases) collect(alias, ALIAS_LEAD_WEIGHT, ALIAS_REST_WEIGHT);
  return { page, tokens, squashedNames };
}

export function buildIndexFromComposedPages(pages: PageIndex[]): Index {
  const postings = new Map<string, Map<string, FieldTf>>();
  const fieldLen = new Map<string, FieldTf>();
  const total: FieldTf = [0, 0, 0];
  for (const p of pages) {
    const titleField = [
      p.id,
      ...(p.legacyIds ?? []),
      p.title,
      ...(p.displayTitle && p.displayTitle !== p.title ? [p.displayTitle] : []),
      ...p.aliases,
    ].join(" ");
    const fields = [titleField, p.summary, p.text];
    const len: FieldTf = [0, 0, 0];
    fields.forEach((text, f) => {
      const ts = terms(text);
      len[f] = ts.length;
      for (const t of ts) {
        let byPage = postings.get(t);
        if (!byPage) {
          byPage = new Map();
          postings.set(t, byPage);
        }
        let tf = byPage.get(p.id);
        if (!tf) {
          tf = [0, 0, 0];
          byPage.set(p.id, tf);
        }
        tf[f] = (tf[f] ?? 0) + 1;
      }
    });
    fieldLen.set(p.id, len);
    total.forEach((_, f) => {
      total[f] = (total[f] ?? 0) + (len[f] ?? 0);
    });
  }
  return {
    pages,
    ...buildLookupMaps(pages),
    postings,
    fieldLen,
    avgLen: total.map((n) => n / Math.max(1, pages.length)) as unknown as FieldTf,
  };
}

const HEX64_RE = /^[a-f0-9]{64}$/;
const validatedEnvelopes = new WeakSet<object>();

function isNonNegativeFinite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

function isStringArray(v: unknown, nonEmptyItems = false): v is string[] {
  if (!Array.isArray(v)) return false;
  for (let i = 0; i < v.length; i++) {
    const item = v[i];
    if (typeof item !== "string" || (nonEmptyItems && !item)) return false;
  }
  return true;
}

function isRelationsArray(v: unknown): boolean {
  if (!Array.isArray(v)) return false;
  for (let i = 0; i < v.length; i++) {
    const rel = v[i] as Record<string, unknown> | null | undefined;
    if (
      !rel ||
      typeof rel !== "object" ||
      typeof rel.to !== "string" ||
      !rel.to ||
      typeof rel.kind !== "string" ||
      !rel.kind ||
      typeof rel.note !== "string" ||
      !rel.note
    ) {
      return false;
    }
  }
  return true;
}

/**
 * 轻量校验预编译检索索引信封与页面表头，避免在主线程对 200 万+倒排整数逐项跑 Zod。
 * 倒排数组的 4 元步长、页面下标越界与词频整数合法性在 `deserializeSearchIndex` 单遍建表时同步校验。
 */
export function validateSearchIndexEnvelope(input: unknown): ReaderSearchIndex {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("检索索引格式非法：根节点必须为对象");
  }
  const obj = input as Record<string, unknown>;
  if (obj.version !== 1) {
    throw new Error(`检索索引版本不受支持：${String(obj.version)}`);
  }
  if (typeof obj.revision !== "string" || !HEX64_RE.test(obj.revision)) {
    throw new Error("检索索引 revision 格式非法");
  }
  if (!Array.isArray(obj.pages)) {
    throw new Error("检索索引 pages 必须为数组");
  }
  if (!Array.isArray(obj.fieldLen) || obj.fieldLen.length !== obj.pages.length) {
    throw new Error("检索索引字段长度与页面数不一致");
  }
  if (
    !Array.isArray(obj.avgLen) ||
    obj.avgLen.length !== 3 ||
    !isNonNegativeFinite(obj.avgLen[0]) ||
    !isNonNegativeFinite(obj.avgLen[1]) ||
    !isNonNegativeFinite(obj.avgLen[2])
  ) {
    throw new Error("检索索引 avgLen 格式非法");
  }
  if (!obj.postings || typeof obj.postings !== "object" || Array.isArray(obj.postings)) {
    throw new Error("检索索引 postings 必须为对象");
  }
  for (let i = 0; i < obj.pages.length; i++) {
    const p = obj.pages[i] as Record<string, unknown> | null | undefined;
    if (
      !p ||
      typeof p !== "object" ||
      typeof p.id !== "string" ||
      !p.id ||
      typeof p.title !== "string" ||
      !p.title ||
      typeof p.summary !== "string" ||
      typeof p.evidence !== "string" ||
      !p.evidence ||
      (p.file !== undefined && typeof p.file !== "string") ||
      (p.displayTitle !== undefined && (typeof p.displayTitle !== "string" || !p.displayTitle)) ||
      (p.legacyIds !== undefined && !isStringArray(p.legacyIds, true)) ||
      (p.aliases !== undefined && !isStringArray(p.aliases, true)) ||
      (p.chapters !== undefined && !isStringArray(p.chapters)) ||
      (p.related !== undefined && !isStringArray(p.related, true)) ||
      (p.relations !== undefined && !isRelationsArray(p.relations))
    ) {
      throw new Error(`检索索引第 ${i} 项页面元数据非法`);
    }
    const len = obj.fieldLen[i];
    if (
      !Array.isArray(len) ||
      len.length !== 3 ||
      !isNonNegativeInt(len[0]) ||
      !isNonNegativeInt(len[1]) ||
      !isNonNegativeInt(len[2])
    ) {
      throw new Error(`检索索引第 ${i} 项 fieldLen 非法`);
    }
  }
  validatedEnvelopes.add(input);
  return input as ReaderSearchIndex;
}

/** 从紧凑序列化索引还原内存 Index，浏览器无需重跑全量分词或加载全部页面正文。 */
export function deserializeSearchIndex(input: unknown): Index {
  const parsed =
    typeof input === "object" && input !== null && validatedEnvelopes.has(input)
      ? (input as ReaderSearchIndex)
      : validateSearchIndexEnvelope(input);
  const pages: PageIndex[] = parsed.pages.map((p) => ({
    id: p.id,
    ...(p.file ? { file: p.file } : {}),
    ...(Array.isArray(p.legacyIds) ? { legacyIds: p.legacyIds } : {}),
    title: p.title,
    ...(p.displayTitle ? { displayTitle: p.displayTitle } : {}),
    aliases: Array.isArray(p.aliases) ? p.aliases : [],
    summary: p.summary,
    chapters: Array.isArray(p.chapters) ? p.chapters : [],
    evidence: p.evidence,
    relations: Array.isArray(p.relations) ? p.relations : [],
    related: Array.isArray(p.related) ? p.related : [],
    text: "",
  }));
  const fieldLen = new Map<string, FieldTf>();
  pages.forEach((p, idx) => {
    const len = parsed.fieldLen[idx]!;
    fieldLen.set(p.id, [len[0], len[1], len[2]]);
  });
  const postings = new Map<string, Map<string, FieldTf>>();
  const pageCount = pages.length;
  for (const [term, flat] of Object.entries(parsed.postings)) {
    if (!term || !Array.isArray(flat) || flat.length === 0 || flat.length % 4 !== 0) {
      throw new Error(`检索词 ${term} 的倒排长度非法`);
    }
    const byPage = new Map<string, FieldTf>();
    for (let i = 0; i < flat.length; i += 4) {
      const pageIdx = flat[i]!;
      if (!isNonNegativeInt(pageIdx) || pageIdx >= pageCount) {
        throw new Error(`检索词 ${term} 指向越界页面下标`);
      }
      const tf0 = flat[i + 1];
      const tf1 = flat[i + 2];
      const tf2 = flat[i + 3];
      if (!isNonNegativeInt(tf0) || !isNonNegativeInt(tf1) || !isNonNegativeInt(tf2)) {
        throw new Error(`检索词 ${term} 的词频值非法`);
      }
      const page = pages[pageIdx];
      if (!page) continue;
      byPage.set(page.id, [tf0, tf1, tf2]);
    }
    postings.set(term, byPage);
  }
  return {
    pages,
    ...buildLookupMaps(pages),
    postings,
    fieldLen,
    avgLen: [parsed.avgLen[0], parsed.avgLen[1], parsed.avgLen[2]],
  };
}

function splitAsciiSegment(seg: string): string[] {
  const whole = normalizeHexLiterals(seg.toLowerCase());
  const parts =
    /[A-Z]/.test(seg) && seg.length <= 128
      ? seg
          .replace(/([a-z]{2})([A-Z])/g, "$1 $2")
          .replace(/([A-Z])([A-Z][a-z]{2})/g, "$1 $2")
          .replace(/([A-Z][a-z])([A-Z][a-z]{2})/g, "$1 $2")
          .toLowerCase()
          .split(" ")
          .map(normalizeHexLiterals)
          .filter(Boolean)
      : [whole];
  const emitted: string[] = [];
  const push = (t: string) => {
    if (t.length >= 2 && !STOP_EN.has(t) && !emitted.includes(t)) emitted.push(t);
  };
  push(whole);
  if (parts.length > 1) {
    for (const p of parts) push(p);
  }
  return emitted;
}

/** 斜杠复合缩略词（如 Q/K/V、K/V、P/D）在单字母过滤前并回对应检索词，且避免误伤路径里的 foo/p/d。 */
const COMPOUND_SLASH_RE = /(?<![A-Za-z0-9/／])(?:q[/／]k[/／]v|k[/／]v|p[/／]d)(?![A-Za-z0-9/／])/gi;
const normalizeCompoundSlash = (s: string) =>
  s.includes("/") || s.includes("／") ? s.replace(COMPOUND_SLASH_RE, (m) => m.replace(/[/／]/g, "")) : s;

function isAsciiAlnumCode(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

function isTokenJoinerCode(c: number): boolean {
  return c === 95 || c === 45 || (c >= 0x2010 && c <= 0x2015);
}

export function terms(text: string): string[] {
  const s = normalizeCompoundSlash(text);
  const n = s.length;
  const out: string[] = [];
  let i = 0;

  while (i < n) {
    const c = s.charCodeAt(i);
    if (c >= 0x3400 && c <= 0x9fff) {
      let j = i + 1;
      while (j < n) {
        const cj = s.charCodeAt(j);
        if (cj < 0x3400 || cj > 0x9fff) break;
        j++;
      }
      for (let k = i; k + 2 <= j; k++) out.push(s.slice(k, k + 2));
      i = j;
      continue;
    }

    if (isAsciiAlnumCode(c)) {
      let j = i;
      let hasUpper = false;
      let segCount = 1;
      let hasHexPrefix = false;
      let segStart = i;
      let segStarts: number[] | undefined;
      let segEnds: number[] | undefined;

      while (j < n) {
        const cj = s.charCodeAt(j);
        if (isAsciiAlnumCode(cj)) {
          if (cj >= 65 && cj <= 90) hasUpper = true;
          if (!hasHexPrefix && (cj === 120 || cj === 88) && j > segStart && s.charCodeAt(j - 1) === 48) {
            hasHexPrefix = true;
          }
          j++;
          continue;
        }
        if (isTokenJoinerCode(cj) && j + 1 < n && isAsciiAlnumCode(s.charCodeAt(j + 1))) {
          if (!segStarts) {
            segStarts = [segStart];
            segEnds = [j];
          } else {
            segStarts.push(segStart);
            segEnds!.push(j);
          }
          segCount++;
          j++;
          segStart = j;
          continue;
        }
        break;
      }

      if (segCount === 1) {
        const segLen = j - i;
        if (!hasUpper && !hasHexPrefix) {
          if (segLen >= 2) {
            const seg = s.slice(i, j);
            if (!STOP_EN.has(seg)) out.push(seg);
          }
        } else {
          const seg = s.slice(i, j);
          for (const sub of splitAsciiSegment(seg)) out.push(sub);
        }
      } else {
        segStarts!.push(segStart);
        segEnds!.push(j);
        const perToken = new Set<string>();
        let joinedRaw = "";
        for (let idx = 0; idx < segStarts!.length; idx++) {
          const seg = s.slice(segStarts![idx], segEnds![idx]);
          joinedRaw += seg;
          for (const sub of splitAsciiSegment(seg)) perToken.add(sub);
        }
        const joined = normalizeHexLiterals(joinedRaw.toLowerCase());
        if (joined.length >= 2 && joined.length <= MAX_JOINED_TERM_LENGTH && !STOP_EN.has(joined)) {
          perToken.add(joined);
        }
        for (const t of perToken) out.push(t);
      }
      i = j;
      continue;
    }

    i++;
  }
  return out;
}

const STOP_EN = new Set(["is", "the", "a", "an", "of", "to", "in", "on", "what", "how", "why", "and"]);
const MAX_JOINED_TERM_LENGTH = 96;

const BM25_K1 = 1.2;
const BM25_B = 0.75;
const FIELD_WEIGHT: FieldTf = [5, 2.5, 1];
const SHORT_LATIN_FIELDS = new Set([0]);
const BODY_ONLY_IDF_CAP = 0.5;

function idf(pagesTotal: number, df: number): number {
  return Math.log(1 + (pagesTotal - df + 0.5) / (df + 0.5));
}

function weightedTf(index: Index, pageId: string, tf: FieldTf, fields?: Set<number>): number {
  const len = index.fieldLen.get(pageId)!;
  let sum = 0;
  for (let f = 0; f < 3; f++) {
    if (fields && !fields.has(f)) continue;
    if (!tf[f]) continue;
    const lenNorm = 1 - BM25_B + (BM25_B * len[f]!) / Math.max(1, index.avgLen[f]!);
    sum += (FIELD_WEIGHT[f]! * tf[f]!) / lenNorm;
  }
  return sum;
}

const saturate = (wtf: number) => wtf / (BM25_K1 + wtf);

const SYMPTOM_RULES: readonly { pattern: RegExp; targets: readonly [string, string] }[] = [
  {
    pattern:
      /(?:一卡一卡|一顿一顿|断断续续|流式[^\n，。；？?!！]{0,6}(?:卡|顿|慢|停顿)|(?:回答|输出|生成|吐字|出字)[^\n，。；？?!！]{0,6}(?:一卡|一顿|卡顿|很卡|老卡|变慢|很慢|停顿)|吐字(?:慢|卡))/,
    targets: ["inference-performance-walkthrough", "inference-performance-troubleshooting"],
  },
  {
    pattern:
      /(?:显存(?:莫名|突然|一下|总是|老是|直接)?(?:满了|占满|打满|爆了|撑爆|不够|不足|溢出)|爆显存|\boom\b|out of memory)/i,
    targets: ["kv-cache-memory-profiling", "device-memory"],
  },
  {
    pattern:
      /(?:batch(?:\s*size)?\s*(?:变小|上不去|很小|掉下来|缩水|跑不满)|批(?:处理)?大小(?:变小|上不去|很小)|并发(?:数|量)?(?:上不去|跑不满|提不上来|变小|很低))/,
    targets: ["continuous-batching", "vllm-scheduler"],
  },
  {
    pattern:
      /(?:(?:长|大|超长)\s*(?:prompt|输入|请求|上下文|文本)[^\n]{0,20}(?:抖|卡|慢|堵|阻塞|影响|拖慢|停顿)|(?:抖|卡|慢|阻塞|拖慢)[^\n]{0,12}(?:别的请求|其他请求|别人))/,
    targets: ["chunked-prefill", "inference-performance-walkthrough"],
  },
];

const COLLOQUIAL_EXPANSION_WEIGHT = 0.65;
const COLLOQUIAL_TERM_EXPANSIONS: readonly { pattern: RegExp; phrases: readonly string[] }[] = [
  {
    pattern: /(?:第一个|首个|头一个)\s*(?:字|词|token)|首\s*词/i,
    phrases: ["prefill", "预填充", "首 token 延迟", "首字延迟"],
  },
  {
    pattern: /(?:吐字|蹦字)(?:快|慢|速度|阶段)?/,
    phrases: ["decode", "解码"],
  },
  {
    pattern:
      /(?:温度[^\n]{0,8}0|temperature\s*=\s*0)[^\n]{0,20}(?:差别|不同|不一致|对不上|变了)|(?:凑批|同批|并批)[^\n]{0,14}(?:结果|输出|答案)[^\n]{0,10}(?:差别|不同|不一致)/i,
    phrases: ["批不变性", "batch invariance"],
  },
  {
    pattern: /(?<!同)(?:凑批|攒批|拼批|合批)(?![^\n]{0,12}(?:差别|不同|不一致))/,
    phrases: ["连续批处理", "continuous batching"],
  },
  {
    pattern:
      /预填充[^\n]{0,16}(?:解码|生成|吐字)[^\n]{0,14}(?:拆|分开|分离|两拨|两组|两套|不同卡)|(?:拆成|分成)\s*两(?:拨|组|套)\s*卡[^\n]{0,16}(?:预填充|解码)/,
    phrases: ["pd 分离", "disaggregation"],
  },
  {
    pattern: /(?:哪张卡|哪个卡|哪台|谁先)[^\n]{0,14}(?:罪魁祸首|先挂|先崩|先错|先报错|根因)|罪魁祸首/,
    phrases: ["首错", "ei0006"],
  },
  {
    pattern: /(?:一条请求|一个请求|一次请求)[^\n]{0,22}(?:哪几站|哪几步|几站|几步|全流程|全过程|经历了)/,
    phrases: ["请求鸟瞰", "一条请求的七站", "请求生命周期"],
  },
  {
    pattern:
      /(?<![\d.])60\.96(?![\d])(?=\s*(?:(?:gib|gb)(?!\s*(?:\/|p)\s*s)\b|显存|容量|可见|卡))|(?:显存|容量|hbm|910b3?)[^\n]{0,20}(?<![\d.])60\.96(?![\d])(?!\s*(?:ghz|mhz|khz|hz|(?:gib|gb|mib|mb|tb)\s*(?:\/|p)\s*s)\b)|(?:64\s*(?:gib|gb)(?!\s*(?:\/|p)\s*s)\b|32\s*(?:gib|gb)(?!\s*(?:\/|p)\s*s)\b)[^\n]{0,20}(?:只看到|只有|少了|可见显存|可用显存)/i,
    phrases: ["显存预算", "determine_available_memory", "910b3 实测"],
  },
  {
    pattern: /dest buffer device_id[^\n]{0,40}endpoint count/i,
    phrases: ["adxl", "mooncakeconnectorv1"],
  },
];

const TERM_KEY_EXPANSION_WEIGHT = 1;
const TERM_KEY_EXPANSIONS: readonly { pattern: RegExp; unless?: RegExp; keys: readonly string[] }[] = [
  {
    pattern: /二级流水|(?:算子|任务)(?:异步)?下发队列|\btask[\s_-]*queue\b/i,
    keys: ["taskqueueenable"],
  },
  {
    pattern: /块扩散|\bblock[\s_-]*diffusion\b/i,
    keys: ["dflash"],
  },
  {
    pattern: /绑\s*(?:cpu\s*)?核|(?:\bcpu|\bnuma|线程)\s*(?:亲和|绑定)/i,
    keys: ["cpubinding"],
  },
  {
    pattern: /静态大页|大页内存|hugetlb|nr_hugepages|\bhuge[\s_-]*pages\b/i,
    unless: /透明大页|transparent[\s_-]*huge|\bthp\b|madv_hugepage/i,
    keys: ["hugetlb", "hugetlbfs", "nrhugepages", "hugepages"],
  },
  {
    pattern: /透明大页|\btransparent[\s_-]*huge[\s_-]*pages?\b|\bthp\b/i,
    keys: ["madvhugepage", "hugepage"],
  },
];

function looksLikeRawTrace(query: string): boolean {
  return (
    errorFragments(query).length > 0 ||
    /traceback \(most recent call last\)|^\s*file\s+["'][^"'\n]+["'],\s*line\s+\d+|\b[a-z_][\w.]*(?:error|exception|fault)\s*:/im.test(
      query,
    )
  );
}

function matchedTermKeyRules(index: Index, q: string) {
  return TERM_KEY_EXPANSIONS.filter(
    (rule) =>
      rule.pattern.test(q) && !rule.unless?.test(q) && rule.keys.some((k) => index.postings.get(k)?.size),
  );
}

type ScoredEntry = { page: PageIndex; score: number; how: Hit["how"] };

function scoreTermKeyExpansions(
  index: Index,
  rules: ReturnType<typeof matchedTermKeyRules>,
  explicit: ReadonlySet<string>,
  add: (page: PageIndex, points: number, how: Hit["how"]) => void,
): void {
  for (const rule of rules) {
    const best = new Map<string, number>();
    for (const key of new Set(rule.keys)) {
      if (explicit.has(key)) continue;
      const byPage = index.postings.get(key);
      if (!byPage?.size) continue;
      const keyIdf = idf(index.pages.length, index.docFreq?.get(key) ?? byPage.size);
      for (const [pageId, tf] of byPage) {
        const points = TERM_KEY_EXPANSION_WEIGHT * keyIdf * saturate(weightedTf(index, pageId, tf));
        if (points > (best.get(pageId) ?? 0)) best.set(pageId, points);
      }
    }
    for (const [pageId, points] of best) {
      const page = index.byId.get(pageId);
      if (page) add(page, points, "keyword");
    }
  }
}

const SHORT_TWO_LETTER_STOP = new Set([
  "am",
  "an",
  "as",
  "at",
  "be",
  "by",
  "do",
  "go",
  "he",
  "if",
  "in",
  "is",
  "it",
  "me",
  "my",
  "no",
  "of",
  "ok",
  "on",
  "or",
  "so",
  "to",
  "up",
  "us",
  "we",
]);

interface ShortDomainAbbrevRule {
  readonly preferredIds: readonly string[];
  readonly namePrefixes: readonly string[];
  readonly postingKeys: readonly string[];
}

const SHORT_DOMAIN_ABBREV_RULES: Readonly<Record<string, ShortDomainAbbrevRule>> = {
  ds: {
    preferredIds: ["deepseek-v4-1-flash", "deepseek-serving-case", "dspark"],
    namePrefixes: ["deepseek", "dspark"],
    postingKeys: ["deepseek", "dspark"],
  },
  qw: {
    preferredIds: ["hf-model-anatomy", "one-request", "gqa"],
    namePrefixes: ["qwen"],
    postingKeys: ["qwen", "qwen3"],
  },
  gl: {
    preferredIds: ["glm-5-3-flash", "glm-5-3-flash-baseline", "glm-5-3-flash-two-node"],
    namePrefixes: ["glm"],
    postingKeys: ["glm", "glm5"],
  },
  rf: {
    preferredIds: ["rfork"],
    namePrefixes: ["rfork"],
    postingKeys: ["rfork"],
  },
  mo: {
    preferredIds: ["mooncake-connector", "moe", "moe-comm-dispatch", "kv-pool"],
    namePrefixes: ["mooncake", "moe"],
    postingKeys: ["mooncake", "moe"],
  },
  hc: {
    preferredIds: ["cann-hccl", "hccl-buffer", "collective-communication"],
    namePrefixes: ["hccl", "collectivecommunication", "collective"],
    postingKeys: ["hccl", "collective"],
  },
  ac: {
    preferredIds: ["acl-graph", "ascend-config-system"],
    namePrefixes: ["aclgraph", "ascendconfig", "acl"],
    postingKeys: ["aclgraph", "ascendconfig", "acl"],
  },
  fp: {
    preferredIds: ["low-precision-formats", "quantization", "kv-cache-quantization"],
    namePrefixes: ["fp8", "fp16", "fp4", "fp32"],
    postingKeys: ["fp8", "fp16", "fp4", "fp32"],
  },
  bf: {
    preferredIds: ["low-precision-formats", "quantization"],
    namePrefixes: ["bf16", "bfloat16"],
    postingKeys: ["bf16", "bfloat16"],
  },
  mx: {
    preferredIds: ["low-precision-formats", "quantization", "kv-cache-quantization"],
    namePrefixes: ["mxfp8", "mxfp4"],
    postingKeys: ["mxfp8", "mxfp4"],
  },
};

function standaloneTwoCharAlnumPrefix(query: string): string | undefined {
  const raw = normIdentifierDashes(query).trim();
  if (!/^(?:[A-Za-z]\d|\d[A-Za-z])$/.test(raw)) return undefined;
  return raw.toLowerCase();
}

function standaloneShortLatinQuery(query: string, minLen: 2 | 3, maxLen: number): string | undefined {
  const raw = normalizeCompoundSlash(normIdentifierDashes(query).trim());
  if (!new RegExp(`^[A-Za-z]{${minLen},${maxLen}}$`).test(raw)) return undefined;
  if (splitAsciiSegment(raw).length > 1) return undefined;
  const q = raw.toLowerCase();
  if (GENERIC_SHORT_NAMES.has(q) || STOP_EN.has(q) || SHORT_TWO_LETTER_STOP.has(q)) return undefined;
  return q;
}

function namePrefixQuery(query: string): string | undefined {
  return standaloneShortLatinQuery(query, 3, 64);
}

const PREFIX_RESCUE_MAX_PAGES = 8;

function applyTwoLetterAbbrevRescue(index: Index, query: string, scored: Map<string, ScoredEntry>): void {
  const alnumQ = standaloneTwoCharAlnumPrefix(query);
  if (alnumQ) {
    if (scored.size > 0) return;
    const candidates = new Map<string, { page: PageIndex; value: number }>();
    for (const { page, tokens } of index.nameTokens) {
      let best = 0;
      for (const [token, weight] of tokens) {
        if (token.length <= 16 && /^[a-z0-9]+$/.test(token) && token.startsWith(alnumQ)) {
          const val = weight * (0.7 + (0.3 * alnumQ.length) / token.length);
          if (val > best) best = val;
        }
      }
      if (best > 0) candidates.set(page.id, { page, value: best });
    }
    for (const [term, byPage] of index.postings) {
      if (term.length > 16 || !/^[a-z0-9]+$/.test(term) || !term.startsWith(alnumQ)) continue;
      for (const [pageId, tf] of byPage) {
        if ((tf[0] ?? 0) <= 0 && (tf[1] ?? 0) <= 0) continue;
        const page = index.byId.get(pageId);
        if (!page) continue;
        const val = (tf[0] ?? 0) > 0 ? 0.78 : 0.48;
        const prev = candidates.get(pageId);
        if (!prev || val > prev.value) candidates.set(pageId, { page, value: val });
      }
    }
    if (candidates.size === 0) return;
    const ranked = [...candidates.values()]
      .sort((a, b) => b.value - a.value || (a.page.id < b.page.id ? -1 : a.page.id > b.page.id ? 1 : 0))
      .slice(0, PREFIX_RESCUE_MAX_PAGES);
    const base = FIELD_WEIGHT[0] * Math.max(0.35, idf(Math.max(1, index.pages.length), candidates.size));
    for (const { page, value } of ranked) {
      scored.set(page.id, { page, score: base * value, how: "fuzzy" });
    }
    return;
  }

  const q = standaloneShortLatinQuery(query, 2, 2);
  if (!q) return;

  const rule = SHORT_DOMAIN_ABBREV_RULES[q];
  if (rule) {
    const candidates = new Map<string, { page: PageIndex; value: number }>();
    for (const { page, tokens } of index.nameTokens) {
      let best = 0;
      for (const [token, weight] of tokens) {
        rule.namePrefixes.forEach((pfx, pfxIdx) => {
          if (!token.startsWith(pfx)) return;
          const pfxDiscount = pfxIdx === 0 ? 1 : 0.8;
          const val =
            weight * pfxDiscount * (0.72 + (0.28 * pfx.length) / Math.max(pfx.length, token.length));
          if (val > best) best = val;
        });
      }
      if (best > 0) candidates.set(page.id, { page, value: best });
    }
    for (const key of rule.postingKeys) {
      const byPage = index.postings.get(key);
      if (!byPage) continue;
      for (const [pageId, tf] of byPage) {
        if ((tf[0] ?? 0) <= 0 && (tf[1] ?? 0) <= 0) continue;
        const page = index.byId.get(pageId);
        if (!page) continue;
        const val = (tf[0] ?? 0) > 0 ? 0.86 : 0.56;
        const prev = candidates.get(pageId);
        if (!prev || val > prev.value) candidates.set(pageId, { page, value: val });
      }
    }
    if (candidates.size === 0) return;
    const total = Math.max(1, index.pages.length);
    const cappedDf = Math.min(candidates.size, Math.max(1, Math.floor(total * 0.16)));
    const base = FIELD_WEIGHT[0] * Math.max(0.45, idf(total, cappedDf));
    for (const { page, value } of candidates.values()) {
      const prefIdx = rule.preferredIds.indexOf(page.id);
      const prefBonus = prefIdx >= 0 ? Math.max(0.6, 4.2 - prefIdx * 0.65) : 0;
      const exactRootBonus = rule.namePrefixes.includes(page.id.toLowerCase()) ? 0.25 : 0;
      const floor = base * value + prefBonus + exactRootBonus;
      const prev = scored.get(page.id);
      if (!prev) scored.set(page.id, { page, score: floor, how: "fuzzy" });
      else if (prev.how !== "exact" && floor > prev.score) {
        prev.score = floor + prev.score * 0.05;
        prev.how = "fuzzy";
      }
    }
    return;
  }

  if (scored.size > 0) return;
  const fallback = new Map<string, { page: PageIndex; value: number }>();
  for (const page of index.pages) {
    const idLower = normDashes(page.id).toLowerCase();
    const segs = idLower.split(/[-_]+/).filter(Boolean);
    const initials = segs.length >= 2 ? segs.map((s) => s[0]).join("") : "";
    if (/^[a-z0-9]{3,4}$/.test(idLower) && idLower.startsWith(q)) {
      fallback.set(page.id, { page, value: 0.9 });
    } else if (initials === q) {
      fallback.set(page.id, { page, value: 0.82 });
    }
  }
  if (fallback.size === 0 || fallback.size > PREFIX_RESCUE_MAX_PAGES) return;
  const base = FIELD_WEIGHT[0] * Math.max(0.35, idf(Math.max(1, index.pages.length), fallback.size));
  for (const { page, value } of fallback.values()) {
    scored.set(page.id, { page, score: base * value, how: "fuzzy" });
  }
}

function shortPrimaryConceptQuery(query: string, queryTerms: readonly string[]): string | undefined {
  const direct = standaloneShortLatinQuery(query, 2, 3);
  if (direct) return direct;

  const trimmed = normIdentifierDashes(query).trim();
  const flagMatch = trimmed.match(/^--?([A-Za-z]{2,3})(?:(?:[\s=]+)\d+)?$/);
  if (flagMatch?.[1]) {
    return standaloneShortLatinQuery(flagMatch[1], 2, 3);
  }

  if (queryTerms.length === 1 && /^[a-z]{2,3}$/.test(queryTerms[0]!)) {
    const asciiWords = trimmed.match(/[A-Za-z0-9]{2,}/g) ?? [];
    if (asciiWords.length === 1 && asciiWords[0]!.toLowerCase() === queryTerms[0]) {
      return standaloneShortLatinQuery(queryTerms[0]!, 2, 3);
    }
  }
  return undefined;
}

function applyShortPrimaryConceptBoost(
  index: Index,
  query: string,
  queryTerms: readonly string[],
  scored: Map<string, ScoredEntry>,
): void {
  const q = shortPrimaryConceptQuery(query, queryTerms);
  if (!q || scored.size === 0) return;

  const incomingBuildsOn = new Map<string, number>();
  for (const p of index.pages) {
    for (const rel of p.relations ?? []) {
      if (rel.kind === "builds-on" && scored.has(rel.to)) {
        incomingBuildsOn.set(rel.to, (incomingBuildsOn.get(rel.to) ?? 0) + 1);
      }
    }
  }

  for (const entry of scored.values()) {
    if (entry.how === "exact") continue;
    const idLower = normDashes(entry.page.id).toLowerCase();
    const idSegs = idLower.split(/[-_]+/).filter(Boolean);
    const fullInitials = idSegs.length >= 2 ? idSegs.map((s) => s[0]).join("") : "";
    const suffixInitials =
      idSegs.length >= 3
        ? idSegs
            .slice(1)
            .map((s) => s[0])
            .join("")
        : "";
    const titleTerms = terms(entry.page.title);

    let boost = 0;
    if (idLower === q) {
      boost += 2.6;
    } else if (idSegs[0] === q) {
      boost += idSegs.length === 2 ? 1.85 : idSegs.length === 3 ? 0.5 : 0.2;
      if (titleTerms[0] === q) boost += 0.55;
    }
    if (fullInitials === q) {
      boost += 2.25;
    } else if (suffixInitials === q) {
      boost += 1.65;
    }
    if (titleTerms.includes(q)) {
      boost += 0.75;
    }
    const inDeg = incomingBuildsOn.get(entry.page.id) ?? 0;
    if (inDeg > 0 && (idLower === q || idSegs[0] === q || fullInitials === q || suffixInitials === q)) {
      boost += Math.min(0.9, inDeg * 0.12);
    }
    if (boost > 0) {
      entry.score += boost;
    }
  }
}

const SINGLE_CJK_CHAR_RE = /^[\u3400-\u9fff]$/;
const STANDALONE_FAULT_CODE_WRAPPER_RE =
  /^(?:error|err|code|报错|错误码)?[\s:：[\]()]*([a-z0-9]+(?:-[a-z0-9]+)*)[\s:：[\]()]*$/i;

/**
 * 单汉字查询（如「核」「块」「图」）仅扫描页面标题与别名子串（P3-1 / Rebuttal R4）：
 * 严禁向 Tier-1 正文倒排注入单字 CJK unigram，确保分片体积零膨胀且 BM25 精度不受稀释。
 */
function applySingleCjkTitleFallback(
  index: Index,
  normalizedQuery: string,
  scored: Map<string, ScoredEntry>,
): void {
  if (!SINGLE_CJK_CHAR_RE.test(normalizedQuery) || scored.size > 0) return;

  const incomingBuildsOn = new Map<string, number>();
  for (const p of index.pages) {
    for (const rel of p.relations ?? []) {
      if (rel.kind === "builds-on") {
        incomingBuildsOn.set(rel.to, (incomingBuildsOn.get(rel.to) ?? 0) + 1);
      }
    }
  }

  const matched: Array<{ page: PageIndex; weight: number }> = [];
  for (const page of index.pages) {
    const primaryTitles = [page.title, ...(page.displayTitle ? [page.displayTitle] : [])];
    let best = 0;
    for (const title of primaryTitles) {
      if (!title.includes(normalizedQuery)) continue;
      const leadBonus = title.startsWith(normalizedQuery) ? 1.0 : 0.86;
      const brevity = 1 / (1 + 0.035 * Math.min(24, title.length));
      const candidate = leadBonus * (0.72 + 0.28 * brevity);
      if (candidate > best) best = candidate;
    }
    if (best === 0) {
      for (const alias of page.aliases) {
        if (!alias.includes(normalizedQuery)) continue;
        const brevity = 1 / (1 + 0.04 * Math.min(24, alias.length));
        const candidate = 0.64 * (0.75 + 0.25 * brevity);
        if (candidate > best) best = candidate;
      }
    }
    if (best > 0) {
      const inDeg = incomingBuildsOn.get(page.id) ?? 0;
      const typeBonus = page.type === "concept" || page.type === "feature" ? 0.14 : 0;
      matched.push({ page, weight: best + typeBonus + Math.min(0.45, inDeg * 0.06) });
    }
  }
  if (matched.length === 0) return;

  const base = FIELD_WEIGHT[0] * Math.max(0.4, idf(Math.max(1, index.pages.length), matched.length));
  for (const { page, weight } of matched) {
    scored.set(page.id, { page, score: base * weight, how: "keyword" });
  }
}

function pageHasBridgeAnchor(index: Index, pageId: string, anchorTerms: readonly string[]): boolean {
  for (const term of anchorTerms) {
    const tf = index.postings.get(term)?.get(pageId);
    if (tf && ((tf[0] ?? 0) > 0 || (tf[1] ?? 0) > 0 || (tf[2] ?? 0) > 0)) return true;
  }
  return false;
}

/**
 * 故障签名跨通道对齐（P3-2）：将浏览器 `Ctrl+K` 中尚未在页面正文逐字出现的故障签名
 * （`EZ9999` / `EH9999` / `507018` / `KV-PREEMPT`）共享给 `pnpm wiki:find` 与 `@infra-lab/mcp` `wiki_search`，
 * 并验证候选页确实携带对应领域锚点词，保证干净负例索引不产生硬编码幻觉命中且不干扰多词堆栈排序。
 */
function applyFaultSignatureFallback(
  index: Index,
  normalizedQuery: string,
  hasExactHit: boolean,
  scored: Map<string, ScoredEntry>,
  nameMatched: Set<string>,
): void {
  if (hasExactHit) return;
  const standaloneMatch = normalizedQuery.match(STANDALONE_FAULT_CODE_WRAPPER_RE);
  if (standaloneMatch?.[1]) {
    const codeKey = standaloneMatch[1].toLowerCase().replace(/_/g, "-");
    const spec = FAULT_SIGNATURE_CATALOG.find(
      (item) => item.bridgeAnchorTerms && item.code.toLowerCase() === codeKey,
    );
    if (spec?.bridgeAnchorTerms) {
      spec.wikiPageIds.forEach((pageId, rank) => {
        const page = index.byId.get(pageId);
        if (!page || !pageHasBridgeAnchor(index, pageId, spec.bridgeAnchorTerms!)) return;
        nameMatched.add(page.id);
        const floor = rank === 0 ? 120 : Math.max(40, 92 - rank * 12);
        const prev = scored.get(page.id);
        if (!prev || prev.score < floor) {
          scored.set(page.id, {
            page,
            score: floor,
            how: rank === 0 ? "exact" : "keyword",
          });
        }
      });
      return;
    }
  }

  if (scored.size > 0) return;
  for (const spec of FAULT_SIGNATURE_CATALOG) {
    if (!spec.bridgeAnchorTerms) continue;
    const escaped = spec.code.toLowerCase().replace("-", "[-_]");
    if (!new RegExp(`(?<![a-z0-9_-])${escaped}(?![a-z0-9_-])`, "i").test(normalizedQuery)) continue;
    spec.wikiPageIds.forEach((pageId, rank) => {
      const page = index.byId.get(pageId);
      if (!page || !pageHasBridgeAnchor(index, pageId, spec.bridgeAnchorTerms!)) return;
      nameMatched.add(page.id);
      const floor = Math.max(8, 22 - rank * 4);
      const prev = scored.get(page.id);
      if (!prev || prev.score < floor) {
        scored.set(page.id, { page, score: floor, how: "keyword" });
      }
    });
  }
}

function applyNamePrefixFloor(index: Index, query: string, scored: Map<string, ScoredEntry>): void {
  const q = namePrefixQuery(query);
  if (!q) return;
  const strength = new Map<string, { page: PageIndex; value: number }>();
  for (const { page, tokens } of index.nameTokens) {
    let best = 0;
    for (const [token, weight] of tokens) {
      if (!token.startsWith(q)) continue;
      const value = weight * (0.65 + (0.35 * q.length) / token.length);
      if (value > best) best = value;
    }
    if (best > 0) strength.set(page.id, { page, value: best });
  }
  const total = index.pages.length;
  const fanout =
    q.length === 3 ? Math.max(2, Math.floor(0.015 * total)) : Math.max(8, Math.floor(0.08 * total));
  if (strength.size === 0) return;
  let base: number;
  let selected: Iterable<{ page: PageIndex; value: number }> = strength.values();
  if (strength.size <= fanout) {
    base = FIELD_WEIGHT[0] * idf(total, strength.size);
  } else if (scored.size === 0) {
    base = FIELD_WEIGHT[0] * 0.1;
    selected = [...strength.values()]
      .sort((a, b) => {
        if (b.value !== a.value) return b.value - a.value;
        const aId = normDashes(a.page.id).toLowerCase();
        const bId = normDashes(b.page.id).toLowerCase();
        const aLead = aId.startsWith(q) ? 1 : 0;
        const bLead = bId.startsWith(q) ? 1 : 0;
        if (bLead !== aLead) return bLead - aLead;
        const aSegs = aId.split(/[-_]+/).length;
        const bSegs = bId.split(/[-_]+/).length;
        if (aSegs !== bSegs) return aSegs - bSegs;
        return a.page.id < b.page.id ? -1 : a.page.id > b.page.id ? 1 : 0;
      })
      .slice(0, PREFIX_RESCUE_MAX_PAGES);
  } else {
    return;
  }
  for (const { page, value } of selected) {
    const floor = base * value;
    const prev = scored.get(page.id);
    if (!prev) scored.set(page.id, { page, score: floor, how: "fuzzy" });
    else if (prev.how !== "exact" && floor > prev.score) {
      prev.score = floor + prev.score * 0.05;
      prev.how = "fuzzy";
    }
  }
}

function singleCompoundQuery(
  query: string,
): { whole: string; parts: string[]; unverifiableDigits: boolean } | undefined {
  const raw = normIdentifierDashes(query.trim());
  const core = raw.replace(/^(?:--?|_+)/, "").replace(/_+$/, "");
  let segments: string[];
  if (/^[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)+$/.test(core)) segments = core.split(/[_-]/);
  else if (/^[A-Za-z0-9]+$/.test(core) && splitAsciiSegment(core).length > 1) {
    segments = core
      .replace(/([a-z]{2})([A-Z])/g, "$1 $2")
      .replace(/([A-Z])([A-Z][a-z]{2})/g, "$1 $2")
      .replace(/([A-Z][a-z])([A-Z][a-z]{2})/g, "$1 $2")
      .split(" ")
      .filter(Boolean);
  } else return undefined;
  const whole = normalizeHexLiterals(segments.join("").toLowerCase());
  const parts = [...new Set(terms(core))].filter((t) => t !== whole);
  const unverifiableDigits = segments.some(
    (s) => /\d/.test(s) && !parts.includes(normalizeHexLiterals(s.toLowerCase())),
  );
  return { whole, parts, unverifiableDigits };
}

function compoundIdentifierAllowedPages(
  index: Index,
  query: string,
  scored: Map<string, ScoredEntry>,
  nameMatched: ReadonlySet<string>,
): Set<string> | undefined {
  const compound = singleCompoundQuery(query);
  if (!compound) return undefined;
  const allowed = new Set(nameMatched);
  for (const { page, squashedNames } of index.nameTokens) {
    if (squashedNames.has(compound.whole)) allowed.add(page.id);
  }
  const wholePosting = index.postings.get(compound.whole);
  if (wholePosting?.size) {
    for (const id of wholePosting.keys()) allowed.add(id);
    return allowed;
  }
  if (compound.unverifiableDigits) return allowed;
  const { parts } = compound;
  const digitParts = parts.flatMap((p, i) => (/\d/.test(p) ? [i] : []));
  if (parts.length < 2) return digitParts.length ? allowed : undefined;
  const total = index.pages.length;
  const partIdf = parts.map((p) => idf(total, index.docFreq?.get(p) ?? index.postings.get(p)?.size ?? 0));
  const totalIdf = partIdf.reduce((s, v) => s + v, 0);
  let top = 0;
  partIdf.forEach((v, i) => {
    if (v > partIdf[top]!) top = i;
  });
  const need = Math.ceil(0.8 * parts.length);
  let covered = false;
  for (const id of scored.keys()) {
    for (let f = 0; f < 3; f++) {
      const hitIdx: number[] = [];
      parts.forEach((p, i) => {
        if (f !== 0 && p.length < 3 && /^[a-z]+$/.test(p)) return;
        if ((index.postings.get(p)?.get(id)?.[f] ?? 0) > 0) hitIdx.push(i);
      });
      if (hitIdx.length < need || !hitIdx.includes(top)) continue;
      if (!digitParts.every((i) => hitIdx.includes(i))) continue;
      const hitIdf = hitIdx.reduce((s, i) => s + partIdf[i]!, 0);
      if (hitIdf < 0.8 * totalIdf) continue;
      allowed.add(id);
      covered = true;
      break;
    }
  }
  if (covered || digitParts.length) return allowed;
  return undefined;
}

const TWO_LETTER_LOWER_ASCII_RE = /^[a-z]{2}$/;

/**
 * Compute the exact closure of posting terms whose Tier-1 body postings (`tf2 > 0`)
 * can ever be read by `retrieve(rawQuery, index, opts)`.
 *
 * Pure 2-letter ASCII terms (`/^[a-z]{2}$/`) only ever contribute via field 0 (already in Tier-0),
 * so they never need Tier-1 shard hydration.
 */
export function collectQueryPostingTerms(rawQuery: string, index?: Pick<Index, "exact">): string[] {
  const q = norm(normIdentifierDashes(rawQuery));
  if (!q) return [];
  const out = new Set<string>();
  const addBodyTerm = (t: string) => {
    if (t && !TWO_LETTER_LOWER_ASCII_RE.test(t)) out.add(t);
  };

  const ts = [...new Set(terms(normIdentifierDashes(rawQuery)))];
  for (const t of ts) addBodyTerm(t);

  const trimmedAsciiDashes = normIdentifierDashes(rawQuery.trim());
  const isSingleCompoundIdentifier =
    /^(?:--?)?[a-z0-9]+(?:[_.-][a-z0-9]+)*$/i.test(trimmedAsciiDashes) &&
    (ts.length > 1 || /[_.-]/.test(trimmedAsciiDashes));
  if (isSingleCompoundIdentifier) {
    addBodyTerm(squash(q.replace(/^--?/, "")));
  }

  const compound = singleCompoundQuery(rawQuery);
  if (compound) {
    addBodyTerm(compound.whole);
    for (const p of compound.parts) addBodyTerm(p);
  }

  for (const spec of FAULT_SIGNATURE_CATALOG) {
    if (!spec.bridgeAnchorTerms) continue;
    const codeLower = spec.code.toLowerCase();
    const standaloneMatch = q.match(STANDALONE_FAULT_CODE_WRAPPER_RE);
    const matchesStandalone = standaloneMatch?.[1]?.toLowerCase().replace(/_/g, "-") === codeLower;
    const escaped = codeLower.replace("-", "[-_]");
    const matchesEmbedded =
      matchesStandalone || new RegExp(`(?<![a-z0-9_-])${escaped}(?![a-z0-9_-])`, "i").test(q);
    if (matchesEmbedded) {
      for (const anchor of spec.bridgeAnchorTerms) addBodyTerm(anchor);
    }
  }

  // `retrieve()` only runs colloquial & term-key expansions when there is no exact title/alias hit.
  if (!index?.exact.has(q)) {
    for (const rule of COLLOQUIAL_TERM_EXPANSIONS) {
      if (!rule.pattern.test(q)) continue;
      for (const phrase of rule.phrases) {
        for (const et of terms(phrase)) addBodyTerm(et);
      }
    }

    if (!looksLikeRawTrace(rawQuery)) {
      for (const rule of TERM_KEY_EXPANSIONS) {
        if (rule.pattern.test(q) && !rule.unless?.test(q)) {
          for (const k of rule.keys) addBodyTerm(k);
        }
      }
    }
  }

  return [...out];
}

export function retrieve(query: string, index: Index, opts: RetrieveOptions = {}): Hit[] {
  const limit = opts.limit ?? 5;
  const q = norm(normIdentifierDashes(query));
  if (!q) return [];

  const scored = new Map<string, { page: PageIndex; score: number; how: Hit["how"] }>();
  const add = (page: PageIndex, points: number, how: Hit["how"]) => {
    const prev = scored.get(page.id);
    if (prev) prev.score += points;
    else scored.set(page.id, { page, score: points, how });
  };

  const hit = index.exact.get(q);
  if (hit) scored.set(hit.id, { page: hit, score: 1000, how: "exact" });

  const nameMatched = new Set<string>();
  if (hit) nameMatched.add(hit.id);
  if (!hit) {
    const named = new Map<string, PageIndex>();
    for (const [name, page] of index.exact) {
      if (!q.includes(name)) continue;
      if (!/^(?:--?)?[a-z0-9][a-z0-9_./ -]+$/.test(name) && !/^[\u3400-\u9fff]{4,}$/.test(name)) continue;
      if (GENERIC_SHORT_NAMES.has(name)) continue;
      if (
        name !== page.id.toLowerCase() &&
        /^[a-z]{2,3}$/.test(name) &&
        index.pages.length >= 20 &&
        (index.docFreq?.get(name) ?? index.postings.get(name)?.size ?? 0) > index.pages.length * 0.65
      ) {
        continue;
      }
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const leftGuard = /^[a-z]{2,3}$/.test(name) ? "(?<![a-z0-9_.-])" : "(?<![a-z0-9_-])";
      const squashedContainer = squashNorm(name.replace(/^--?/, ""));
      const isContainerNamespace = (SQUASHED_NAMESPACE_PREFIXES as readonly string[]).includes(
        squashedContainer,
      );
      const rightGuard = isContainerNamespace ? "(?![a-z0-9_]|\\.[a-z0-9_])" : "(?![a-z0-9_])";
      if (new RegExp(`${leftGuard}${escaped}${rightGuard}`).test(q)) named.set(page.id, page);
    }
    for (const page of named.values()) {
      nameMatched.add(page.id);
      add(page, FIELD_WEIGHT[0] * idf(index.pages.length, named.size), "keyword");
    }
  }

  let hasFuzzyMatch = false;
  if (!hit) {
    const patterns = new Set<string>();
    const candidates = [
      ...(q.match(/[a-z0-9_\-. ]{4,}/g) ?? []),
      ...(q.match(/--?[a-z0-9][a-z0-9_.-]{2,}|[a-z0-9]+(?:[_.-][a-z0-9]+)+/g) ?? []),
    ];
    for (const frag of candidates) {
      const f = squash(frag);
      if (f.length >= MIN_FUZZY) patterns.add(f);
    }
    for (const pattern of patterns) {
      const matched = new Map<string, { page: PageIndex; closeness: number }>();
      for (const [key, page] of index.squashed) {
        if (!sameish(key, pattern)) continue;
        const closeness = Math.min(key.length, pattern.length) / Math.max(key.length, pattern.length);
        const prev = matched.get(page.id);
        if (!prev || closeness > prev.closeness) matched.set(page.id, { page, closeness });
      }
      if (!matched.size) continue;
      hasFuzzyMatch = true;
      const patternIdf = idf(index.pages.length, matched.size);
      for (const { page, closeness } of matched.values()) {
        nameMatched.add(page.id);
        add(page, patternIdf * closeness * saturate(weightedTf(index, page.id, [1, 0, 0])), "fuzzy");
      }
    }
  }

  const ts = [...new Set(terms(normIdentifierDashes(query)))];
  const termKeyRules = !hit && !looksLikeRawTrace(query) ? matchedTermKeyRules(index, q) : [];

  const trimmedAsciiDashes = normIdentifierDashes(query.trim());
  const isSingleCompoundIdentifier =
    /^(?:--?)?[a-z0-9]+(?:[_.-][a-z0-9]+)*$/i.test(trimmedAsciiDashes) &&
    (ts.length > 1 || /[_.-]/.test(trimmedAsciiDashes));
  const squashedWholeQuery = squash(q.replace(/^--?/, ""));
  const hasDotNamespace = trimmedAsciiDashes.includes(".");
  const dotParts = hasDotNamespace ? trimmedAsciiDashes.replace(/^--?/, "").split(".") : [];
  const hasKnownDotContainerPrefix =
    dotParts.length >= 2 &&
    Boolean(dotParts[1]) &&
    (SQUASHED_NAMESPACE_PREFIXES as readonly string[]).includes(squash(dotParts[0]!));
  const leafTermSet = hasKnownDotContainerPrefix ? new Set(terms(dotParts.slice(1).join("."))) : undefined;
  const containerPrefixOnlyTerms = leafTermSet ? new Set(ts.filter((t) => !leafTermSet.has(t))) : undefined;
  const atomicTermsToVerify = hasDotNamespace
    ? dotParts.flatMap((seg) => {
        const segTerms = terms(seg);
        const joinedSeg = squash(seg);
        return segTerms.length > 1 ? segTerms.filter((t) => t !== joinedSeg) : segTerms;
      })
    : ts;
  const rejectHallucinatedCompound =
    !hit &&
    !hasFuzzyMatch &&
    termKeyRules.length === 0 &&
    isSingleCompoundIdentifier &&
    !index.postings.has(squashedWholeQuery) &&
    atomicTermsToVerify.some(
      (t) => t.length >= 3 && /[a-z]/.test(t) && t !== squashedWholeQuery && !index.postings.has(t),
    );

  const scorePostingTerms = (queryTerms: Iterable<string>, weight: number) => {
    for (const t of queryTerms) {
      const termWeight = containerPrefixOnlyTerms?.has(t) ? weight * 0.15 : weight;
      const byPage = index.postings.get(t);
      if (!byPage) continue;
      const fields = t.length < 3 && /^[a-z]+$/.test(t) ? SHORT_LATIN_FIELDS : undefined;
      const df = fields
        ? [...byPage.entries()].filter(([, tf]) => tf[0]! > 0).length
        : (index.docFreq?.get(t) ?? byPage.size);
      if (!df) continue;
      const anchored = [...byPage.values()].some((tf) => tf[0]! > 0 || tf[1]! > 0);
      const capUnanchoredNoise = !anchored && (/^[\u3400-\u9fff]{2}$/.test(t) || /^\d+$/.test(t));
      const termIdf = capUnanchoredNoise
        ? Math.min(idf(index.pages.length, df), BODY_ONLY_IDF_CAP)
        : idf(index.pages.length, df);
      for (const [pageId, tf] of byPage) {
        const wtf = weightedTf(index, pageId, tf, fields);
        if (wtf > 0) add(index.byId.get(pageId)!, termWeight * termIdf * saturate(wtf), "keyword");
      }
    }
  };

  if (!rejectHallucinatedCompound) {
    scorePostingTerms(ts, 1);
    if (!hit) {
      const explicitSet = new Set(ts);
      const expandedTerms = new Set<string>();
      for (const rule of COLLOQUIAL_TERM_EXPANSIONS) {
        if (!rule.pattern.test(q)) continue;
        for (const phrase of rule.phrases) {
          for (const et of terms(phrase)) {
            if (!explicitSet.has(et)) expandedTerms.add(et);
          }
        }
      }
      if (expandedTerms.size > 0) {
        scorePostingTerms(expandedTerms, COLLOQUIAL_EXPANSION_WEIGHT);
      }
      scoreTermKeyExpansions(index, termKeyRules, explicitSet, add);
    }
  }

  if (errorFragments(query).length === 0) {
    const symptomBase = idf(index.pages.length, Math.min(2, Math.max(1, index.pages.length)));
    let symptomAdded = 0;
    const seenTargets = new Set<string>();
    for (const rule of SYMPTOM_RULES) {
      if (!rule.pattern.test(q)) continue;
      for (const [rank, targetId] of rule.targets.entries()) {
        if (symptomAdded >= 2) break;
        if (seenTargets.has(targetId)) continue;
        const page = index.byId.get(targetId);
        if (!page) continue;
        seenTargets.add(targetId);
        symptomAdded++;
        const floor = (rank === 0 ? 2.1 : 1.9) * symptomBase;
        const prev = scored.get(page.id);
        if (prev) prev.score = Math.max(prev.score, floor);
        else scored.set(page.id, { page, score: floor, how: "keyword" });
      }
      if (symptomAdded >= 2) break;
    }
  }

  applyNamePrefixFloor(index, query, scored);
  applyTwoLetterAbbrevRescue(index, query, scored);
  applyShortPrimaryConceptBoost(index, query, ts, scored);
  applySingleCjkTitleFallback(index, q, scored);
  applyFaultSignatureFallback(index, q, Boolean(hit), scored, nameMatched);

  if (!rejectHallucinatedCompound) {
    const allowed = compoundIdentifierAllowedPages(index, query, scored, nameMatched);
    if (allowed) {
      for (const id of [...scored.keys()]) if (!allowed.has(id)) scored.delete(id);
    }
  }

  for (const entry of scored.values())
    if (entry.how !== "exact") entry.score = Math.round(entry.score * 1000) / 1000;

  const direct = [...scored.values()]
    .sort((a, b) => b.score - a.score || (a.page.id < b.page.id ? -1 : a.page.id > b.page.id ? 1 : 0))
    .slice(0, limit);

  const toHit = ({ page, score, how }: { page: PageIndex; score: number; how: Hit["how"] }): Hit => ({
    id: page.id,
    title: pageDisplayTitle(page),
    summary: page.summary,
    evidence: page.evidence,
    score,
    how,
  });

  const corpus = retrieveCorpus(query, opts.corpus ?? [], limit);
  const primary = [...corpus, ...direct.map(toHit)].slice(0, limit);
  if (!opts.expand || direct.length === 0) return primary;

  const seen = new Set(direct.map((d) => d.page.id));
  const expanded: Hit[] = [];
  for (const d of direct) {
    for (const rid of index.adjacency.get(d.page.id) ?? []) {
      if (seen.has(rid)) continue;
      const page = index.byId.get(rid);
      if (!page) continue;
      seen.add(rid);
      expanded.push({
        ...toHit({ page, score: scored.get(rid)?.score ?? 0, how: "related" }),
        via: d.page.id,
      });
    }
  }
  expanded.sort((a, b) => b.score - a.score);
  return [...primary, ...expanded.slice(0, Math.max(0, opts.expansionLimit ?? limit))];
}
