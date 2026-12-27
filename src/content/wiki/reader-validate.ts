/**
 * Lightweight, Zod-free runtime validators for reader manifests, full snapshots,
 * lazy pages, causal graphs, and evidence packs used by `reader-store.ts`.
 * Enforces every structural & referential invariant of `schema.ts` / `evidence-schema.ts`
 * without pulling the ~55 KB Zod runtime into client bundles.
 */
import type { EvidenceEntry, ReaderPageEvidence } from "./evidence-controller";
import { isPackedHastRoot, type PackedHastNode } from "./hast-pack";
import {
  type Backlink,
  type CompiledNode,
  collectLegacyIdConflicts,
  EVIDENCE_LEVELS,
  type EvidenceLevel,
  formatLegacyIdConflict,
  ID_RE,
  isSourceRef,
  PAGE_ORIGINS,
  PAGE_TYPES,
  type PageOrigin,
  type PageType,
  RAW_SNAPSHOT_RE,
  RELATION_KINDS,
  REVISION_HEX_RE,
  type ReaderGraph,
  type ReaderPage,
  type RegistryEntry,
  type Relation,
  type RelationKind,
  type SkippedPage,
  TOC_PART_IDS,
  type TocPartId,
  type WikiGraphEdge,
} from "./refs";
import type { ReaderSearchIndex } from "./schema";
import { validateSearchIndexEnvelope } from "./search-core";

const PAGE_TYPE_SET = new Set<string>(PAGE_TYPES);
const PAGE_ORIGIN_SET = new Set<string>(PAGE_ORIGINS);
const EVIDENCE_SET = new Set<string>(EVIDENCE_LEVELS);
const RELATION_KIND_SET = new Set<string>(RELATION_KINDS);
const TOC_PART_SET = new Set<string>(TOC_PART_IDS);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CHAPTER_RE = /^\d{2}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function fail(msg: string): never {
  throw new Error(msg);
}

function assertString(v: unknown, msg: string): string {
  if (typeof v !== "string") fail(msg);
  return v;
}

function assertStringArray(v: unknown, msg: string, check?: (item: string) => boolean): string[] {
  if (!Array.isArray(v)) fail(msg);
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string" || (check && !check(item))) fail(msg);
    out.push(item);
  }
  return out;
}

function parseRelations(v: unknown): Relation[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) fail("relations 必须是数组");
  return v.map((item) => {
    if (!isRecord(item)) fail("relation 项格式无效");
    const to = assertString(item.to, "relation.to 无效");
    const kind = assertString(item.kind, "relation.kind 无效");
    const note = assertString(item.note, "relation.note 无效");
    if (!ID_RE.test(to) || !RELATION_KIND_SET.has(kind) || note.length === 0) {
      fail("relation 字段不合法");
    }
    return { to, kind: kind as RelationKind, note };
  });
}

function parseBacklinks(v: unknown): Backlink[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) fail("backlinks 必须是数组");
  return v.map((item) => {
    if (!isRecord(item)) fail("backlink 项格式无效");
    const from = assertString(item.from, "backlink.from 无效");
    const kind = assertString(item.kind, "backlink.kind 无效");
    const note = assertString(item.note, "backlink.note 无效");
    if (!ID_RE.test(from)) fail("backlink.from 必须是 kebab-case");
    return { from, kind, note };
  });
}

function parseLegacyAnchors(v: unknown): Record<string, string> | undefined {
  if (v === undefined) return undefined;
  if (!isRecord(v)) fail("legacyAnchors 格式无效");
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) {
    if (!k || typeof val !== "string" || !val.trim()) fail("legacyAnchors 键值无效");
    out[k] = val.trim();
  }
  return out;
}

function parseSkipped(v: unknown): SkippedPage[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) fail("skipped 必须是数组");
  return v.map((item) => {
    if (!isRecord(item)) fail("skipped 项格式无效");
    return {
      id: assertString(item.id, "skipped.id 无效"),
      file: assertString(item.file, "skipped.file 无效"),
      reason: assertString(item.reason, "skipped.reason 无效"),
    };
  });
}

function isCompiledNode(v: unknown): v is CompiledNode {
  if (!isRecord(v) || typeof v.type !== "string") return false;
  if (v.tagName !== undefined && typeof v.tagName !== "string") return false;
  if (v.value !== undefined && typeof v.value !== "string") return false;
  if (v.properties !== undefined && !isRecord(v.properties)) return false;
  if (v.children !== undefined) {
    if (!Array.isArray(v.children)) return false;
    for (const c of v.children) {
      if (!isCompiledNode(c)) return false;
    }
  }
  return true;
}

function parseDiagrams(v: unknown, strictId: boolean): { id: string; svg: string }[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) fail("diagrams 必须是数组");
  return v.map((item) => {
    if (!isRecord(item)) fail("diagram 项格式无效");
    const id = assertString(item.id, "diagram.id 无效");
    const svg = assertString(item.svg, "diagram.svg 无效");
    if (strictId && (!ID_RE.test(id) || svg.length === 0)) fail("diagram 字段不合法");
    return { id, svg };
  });
}

type ValidatedManifestEntry = RegistryEntry & { hasSources?: boolean | undefined };

function parseRegistryEntry(raw: unknown, allowEmptySources: boolean): ValidatedManifestEntry {
  if (!isRecord(raw)) fail("页面目录项格式无效");
  const id = assertString(raw.id, "页面缺少 id");
  if (!ID_RE.test(id)) fail(`id「${id}」必须是 kebab-case`);
  const title = assertString(raw.title, "页面缺少 title");
  if (!title) fail("title 不得为空");
  const type = assertString(raw.type, "页面缺少 type");
  if (!PAGE_TYPE_SET.has(type)) fail(`未知页面类型 ${type}`);
  const origin = raw.origin === undefined ? "seed" : assertString(raw.origin, "origin 无效");
  if (!PAGE_ORIGIN_SET.has(origin)) fail(`未知来源 ${origin}`);
  const summary = assertString(raw.summary, "页面缺少 summary");
  if (!summary || summary.length > 200) fail("summary 长度非法");
  const evidence = assertString(raw.evidence, "页面缺少 evidence");
  if (!EVIDENCE_SET.has(evidence)) fail(`未知证据等级 ${evidence}`);
  const updated = assertString(raw.updated, "页面缺少 updated");
  if (!DATE_RE.test(updated)) fail("updated 必须是 YYYY-MM-DD");
  const file = assertString(raw.file, "页面缺少 file");
  const order = raw.order === undefined ? 500 : raw.order;
  if (typeof order !== "number" || !Number.isInteger(order) || order < 1 || order > 999) {
    fail("order 必须是 1..999 的整数");
  }
  let toc: RegistryEntry["toc"];
  if (raw.toc !== undefined) {
    if (!isRecord(raw.toc)) fail("toc 格式无效");
    const part = assertString(raw.toc.part, "toc.part 无效");
    const section = assertString(raw.toc.section, "toc.section 无效").trim();
    if (!TOC_PART_SET.has(part) || !section || section.length > 80) fail("toc 字段不合法");
    toc = { part: part as TocPartId, section };
  }
  const legacyIds =
    raw.legacyIds === undefined
      ? undefined
      : assertStringArray(raw.legacyIds, "legacyIds 必须是 kebab-case 数组", (s) => ID_RE.test(s));
  const legacyAnchors = parseLegacyAnchors(raw.legacyAnchors);
  const sources =
    raw.sources === undefined
      ? allowEmptySources
        ? []
        : fail("sources 不得为空")
      : assertStringArray(raw.sources, "sources 字段不合法", isSourceRef);
  if (!allowEmptySources && sources.length === 0) fail("sources 不得为空");
  const rawSources =
    raw.rawSources === undefined
      ? undefined
      : assertStringArray(raw.rawSources, "rawSources 字段不合法", (s) => RAW_SNAPSHOT_RE.test(s));
  if (rawSources && rawSources.length === 0) fail("rawSources 不得为空");
  const aliases =
    raw.aliases === undefined ? [] : assertStringArray(raw.aliases, "aliases 无效", (s) => s.length > 0);
  const chapters =
    raw.chapters === undefined
      ? []
      : assertStringArray(raw.chapters, "chapters 无效", (s) => CHAPTER_RE.test(s));
  const prerequisites =
    raw.prerequisites === undefined
      ? []
      : assertStringArray(raw.prerequisites, "prerequisites 无效", (s) => ID_RE.test(s));
  const verified =
    raw.verified === undefined ? [] : assertStringArray(raw.verified, "verified 无效", (s) => s.length > 0);
  const related =
    raw.related === undefined ? [] : assertStringArray(raw.related, "related 无效", (s) => ID_RE.test(s));
  const contradicts =
    raw.contradicts === undefined ? [] : assertStringArray(raw.contradicts, "contradicts 无效");
  const relations = parseRelations(raw.relations);
  const backlinks = parseBacklinks(raw.backlinks);
  const shortTitle =
    raw.shortTitle === undefined ? undefined : assertString(raw.shortTitle, "shortTitle 无效").trim();
  const displayTitle =
    raw.displayTitle === undefined ? undefined : assertString(raw.displayTitle, "displayTitle 无效");
  let hasSources: boolean | undefined;
  if (raw.hasSources !== undefined) {
    if (typeof raw.hasSources !== "boolean") fail("hasSources 必须为布尔值");
    hasSources = raw.hasSources;
  }

  return {
    ...(toc ? { toc } : {}),
    id,
    ...(legacyIds !== undefined ? { legacyIds } : {}),
    ...(legacyAnchors !== undefined ? { legacyAnchors } : {}),
    title,
    ...(shortTitle ? { shortTitle } : {}),
    ...(displayTitle ? { displayTitle } : {}),
    type: type as PageType,
    origin: origin as PageOrigin,
    summary,
    aliases,
    chapters,
    order,
    prerequisites,
    sources,
    verified,
    evidence: evidence as EvidenceLevel,
    ...(rawSources ? { rawSources } : {}),
    relations,
    related,
    contradicts,
    updated,
    file,
    backlinks,
    ...(hasSources !== undefined ? { hasSources } : {}),
  };
}

function assertUniquePagesAndLegacyIds(
  pages: readonly ValidatedManifestEntry[],
  skipped: readonly SkippedPage[],
): void {
  const seenIds = new Set<string>();
  for (const page of pages) {
    if (seenIds.has(page.id)) fail(`规范 id「${page.id}」重复出现`);
    seenIds.add(page.id);
  }
  const conflicts = collectLegacyIdConflicts(pages, skipped);
  if (conflicts.length > 0) fail(formatLegacyIdConflict(conflicts[0]!));
}

export function validateReaderManifest(input: unknown): {
  kind?: "manifest" | undefined;
  revision: string;
  registry: { version: 1; pages: ValidatedManifestEntry[] };
  skipped: SkippedPage[];
  diagrams?: { id: string; svg: string }[] | undefined;
} {
  if (!isRecord(input)) fail("目录快照格式无效");
  if (input.kind !== undefined && input.kind !== "manifest") fail("目录快照 kind 无效");
  const revision = assertString(input.revision, "目录快照缺少 revision");
  if (!REVISION_HEX_RE.test(revision)) fail("目录快照 revision 格式无效");
  if (!isRecord(input.registry) || input.registry.version !== 1 || !Array.isArray(input.registry.pages)) {
    fail("目录快照 registry 无效");
  }
  const pages = input.registry.pages.map((p) => parseRegistryEntry(p, true));
  const skipped = parseSkipped(input.skipped);
  assertUniquePagesAndLegacyIds(pages, skipped);
  const diagrams = input.diagrams === undefined ? undefined : parseDiagrams(input.diagrams, false);
  return {
    ...(input.kind === "manifest" ? { kind: "manifest" as const } : {}),
    revision,
    registry: { version: 1, pages },
    skipped,
    ...(diagrams !== undefined ? { diagrams } : {}),
  };
}

export function validateReaderSnapshot(input: unknown): {
  revision: string;
  registry: { version: 1; pages: ValidatedManifestEntry[] };
  pageTexts: { file: string; text: string; compiled?: CompiledNode | undefined }[];
  diagrams: { id: string; svg: string }[];
  skipped: SkippedPage[];
  searchIndex: ReaderSearchIndex;
} {
  if (!isRecord(input)) fail("知识库快照格式无效");
  const revision = assertString(input.revision, "知识库快照缺少 revision");
  if (!REVISION_HEX_RE.test(revision)) fail("知识库快照 revision 格式无效");
  if (!isRecord(input.registry) || input.registry.version !== 1 || !Array.isArray(input.registry.pages)) {
    fail("知识库快照 registry 无效");
  }
  const pages = input.registry.pages.map((p) => parseRegistryEntry(p, false));
  const skipped = parseSkipped(input.skipped);
  assertUniquePagesAndLegacyIds(pages, skipped);
  if (!Array.isArray(input.pageTexts)) fail("知识库快照缺少 pageTexts");
  const pageTexts = input.pageTexts.map((pt) => {
    if (!isRecord(pt)) fail("pageText 格式无效");
    const file = assertString(pt.file, "pageText.file 无效");
    const text = assertString(pt.text, "pageText.text 无效");
    let compiled: CompiledNode | undefined;
    if (pt.compiled !== undefined) {
      if (
        !isCompiledNode(pt.compiled) ||
        pt.compiled.type !== "root" ||
        !Array.isArray(pt.compiled.children)
      ) {
        fail("正文编译结果需要根节点");
      }
      compiled = pt.compiled;
    }
    return { file, text, ...(compiled ? { compiled } : {}) };
  });
  const diagrams = parseDiagrams(input.diagrams, true);
  const searchIndex = validateSearchIndexEnvelope(input.searchIndex);

  const paths = new Set(pageTexts.map((p) => p.file));
  if (
    paths.size !== pageTexts.length ||
    pages.length !== pageTexts.length ||
    new Set(pages.map((p) => p.file)).size !== pages.length ||
    pages.some((p) => !paths.has(p.file))
  ) {
    fail("知识库快照目录与正文不完整或重复");
  }
  const ids = new Set(pages.map((p) => p.id));
  if (
    searchIndex.revision !== revision ||
    searchIndex.pages.length !== pages.length ||
    searchIndex.pages.some((p) => !ids.has(p.id))
  ) {
    fail("知识库快照检索索引与正文版本或目录不一致");
  }

  return {
    revision,
    registry: { version: 1, pages },
    pageTexts,
    diagrams,
    skipped,
    searchIndex,
  };
}

export function validateReaderPage(input: unknown): ReaderPage {
  if (!isRecord(input)) fail("单页数据格式无效");
  const revision = assertString(input.revision, "单页数据缺少 revision");
  if (!REVISION_HEX_RE.test(revision)) fail("单页数据 revision 格式无效");
  const file = assertString(input.file, "单页数据缺少 file");
  const text = input.text === undefined ? undefined : assertString(input.text, "单页 text 无效");
  let compiled: CompiledNode | undefined;
  if (input.compiled !== undefined) {
    if (
      !isCompiledNode(input.compiled) ||
      input.compiled.type !== "root" ||
      !Array.isArray(input.compiled.children)
    ) {
      fail("正文编译结果需要根节点");
    }
    compiled = input.compiled;
  }
  let packedCompiled: PackedHastNode | undefined;
  if (input.packedCompiled !== undefined) {
    if (!isPackedHastRoot(input.packedCompiled)) fail("正文紧凑编译结果需要合法根节点");
    packedCompiled = input.packedCompiled;
  }
  if (text === undefined && compiled === undefined && packedCompiled === undefined) {
    fail("单页数据必须包含 text、compiled 或 packedCompiled 之一");
  }
  const legacyAnchors = parseLegacyAnchors(input.legacyAnchors);
  const sources =
    input.sources === undefined
      ? undefined
      : assertStringArray(input.sources, "单页 sources 无效", isSourceRef);
  if (sources && sources.length === 0) fail("单页 sources 不得为空");
  const rawSources =
    input.rawSources === undefined
      ? undefined
      : assertStringArray(input.rawSources, "单页 rawSources 无效", (s) => RAW_SNAPSHOT_RE.test(s));
  if (rawSources && rawSources.length === 0) fail("单页 rawSources 不得为空");
  const relations = input.relations === undefined ? undefined : parseRelations(input.relations);
  const backlinks = input.backlinks === undefined ? undefined : parseBacklinks(input.backlinks);
  const diagrams = parseDiagrams(input.diagrams, true);
  return {
    revision,
    file,
    text: text ?? "",
    ...(compiled ? { compiled } : {}),
    ...(packedCompiled !== undefined ? { packedCompiled } : {}),
    ...(legacyAnchors !== undefined ? { legacyAnchors } : {}),
    ...(sources ? { sources } : {}),
    ...(rawSources ? { rawSources } : {}),
    ...(relations ? { relations } : {}),
    ...(backlinks ? { backlinks } : {}),
    diagrams,
  };
}

export function validateReaderGraph(input: unknown): ReaderGraph {
  if (!isRecord(input)) fail("知识图谱数据格式无效");
  const revision = assertString(input.revision, "知识图谱缺少 revision");
  if (!REVISION_HEX_RE.test(revision)) fail("知识图谱 revision 无效");
  if (!Array.isArray(input.edges)) fail("知识图谱缺少 edges");
  const edges: WikiGraphEdge[] = input.edges.map((e) => {
    if (!isRecord(e)) fail("知识图谱边格式无效");
    const from = assertString(e.from, "edge.from 无效");
    const to = assertString(e.to, "edge.to 无效");
    const kind = assertString(e.kind, "edge.kind 无效");
    const note = assertString(e.note, "edge.note 无效");
    if (!ID_RE.test(from) || !ID_RE.test(to) || !RELATION_KIND_SET.has(kind) || !note) {
      fail("知识图谱边字段不合法");
    }
    return { from, to, kind: kind as RelationKind, note };
  });
  return { revision, edges };
}

const REPO_UNAVAILABLE_REASONS = new Set(["invalid-commit", "missing-file", "out-of-range", "unknown-repo"]);

const RAW_UNAVAILABLE_REASONS = new Set([
  "missing-raw",
  "tampered-raw",
  "unpublished-raw",
  "out-of-range",
  "invalid-raw-ref",
]);

function isPositiveSafeInt(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0;
}

function isNonNegativeSafeInt(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

function validateEvidenceLines(raw: unknown): void {
  if (!Array.isArray(raw)) fail("证据条目缺少 lines 数组");
  for (const item of raw) {
    if (!isRecord(item) || !isPositiveSafeInt(item.number) || typeof item.text !== "string") {
      fail("证据行格式无效");
    }
  }
}

function validateOptionalLineRange(val: Record<string, unknown>): void {
  const hasStart = val.lineStart !== undefined;
  const hasEnd = val.lineEnd !== undefined;
  if (hasStart !== hasEnd) fail("不可用条目的行号起止必须成对出现");
  if (hasStart) {
    if (!isPositiveSafeInt(val.lineStart) || !isPositiveSafeInt(val.lineEnd)) {
      fail("不可用条目的行号必须为正整数");
    }
    if (val.lineEnd < val.lineStart) fail("不可用条目的结束行不能小于起始行");
  }
  if (val.totalLines !== undefined && !isNonNegativeSafeInt(val.totalLines)) {
    fail("不可用条目的 totalLines 无效");
  }
}

function validateEvidenceEntry(val: unknown): EvidenceEntry {
  if (!isRecord(val)) fail("证据包条目格式无效");
  if (typeof val.ref !== "string" || !val.ref) fail("证据条目缺少 ref");
  if (val.kind === "repo") {
    if (typeof val.repo !== "string" || !val.repo) fail("repo 证据缺少 repo");
    if (typeof val.commit !== "string" || !val.commit) fail("repo 证据缺少 commit");
    if (typeof val.path !== "string" || !val.path) fail("repo 证据缺少 path");
    assertStringArray(val.versionRefs, "repo 证据缺少有效 versionRefs");
    if (val.externalHref !== null && typeof val.externalHref !== "string") {
      fail("repo 证据 externalHref 无效");
    }
    if (val.status === "ok") {
      if (
        !isPositiveSafeInt(val.lineStart) ||
        !isNonNegativeSafeInt(val.lineEnd) ||
        !isNonNegativeSafeInt(val.totalLines)
      ) {
        fail("repo ok 证据行号无效");
      }
      validateEvidenceLines(val.lines);
      const lines = val.lines as unknown[];
      if (lines.length === 0) {
        if (val.lineStart !== 1 || val.lineEnd !== 0) fail("空摘录行号范围无效");
      } else if (val.lineEnd < val.lineStart || lines.length !== val.lineEnd - val.lineStart + 1) {
        fail("ok 源码摘录行号范围必须与实际返回行数一致");
      }
      return val as unknown as EvidenceEntry;
    }
    if (val.status === "unavailable") {
      if (typeof val.reason !== "string" || !REPO_UNAVAILABLE_REASONS.has(val.reason)) {
        fail("repo unavailable 原因无效");
      }
      validateOptionalLineRange(val);
      return val as unknown as EvidenceEntry;
    }
    fail("repo 证据 status 无效");
  }
  if (val.kind === "raw") {
    if (val.rawViewerHref !== null && typeof val.rawViewerHref !== "string") {
      fail("raw 证据 rawViewerHref 无效");
    }
    if (val.status === "ok") {
      if (typeof val.path !== "string" || !val.path) fail("raw ok 证据缺少 path");
      if (
        !isPositiveSafeInt(val.lineStart) ||
        !isPositiveSafeInt(val.lineEnd) ||
        !isNonNegativeSafeInt(val.totalLines)
      ) {
        fail("raw ok 证据行号无效");
      }
      validateEvidenceLines(val.lines);
      const lines = val.lines as unknown[];
      if (val.lineEnd < val.lineStart || lines.length !== val.lineEnd - val.lineStart + 1) {
        fail("ok 原文摘录行号范围必须与实际返回行数一致");
      }
      return val as unknown as EvidenceEntry;
    }
    if (val.status === "unavailable") {
      if (typeof val.reason !== "string" || !RAW_UNAVAILABLE_REASONS.has(val.reason)) {
        fail("raw unavailable 原因无效");
      }
      if (val.path !== undefined && typeof val.path !== "string") fail("raw unavailable path 无效");
      validateOptionalLineRange(val);
      return val as unknown as EvidenceEntry;
    }
    fail("raw 证据 status 无效");
  }
  if (val.kind === "url") {
    if (val.status !== "external" || typeof val.externalHref !== "string" || !val.externalHref) {
      fail("url 证据格式无效");
    }
    return val as unknown as EvidenceEntry;
  }
  fail("未知证据条目 kind");
}

export function validateReaderPageEvidence(input: unknown): ReaderPageEvidence {
  if (!isRecord(input)) fail("证据包结构无效");
  if (input.version !== 1) fail("证据包版本无效");
  const revision = assertString(input.revision, "证据包缺少 revision");
  if (!REVISION_HEX_RE.test(revision)) fail("证据包 revision 格式无效");
  const pageId = assertString(input.pageId, "证据包缺少 pageId");
  if (!ID_RE.test(pageId)) fail("证据包 pageId 无效");
  const pageSources = assertStringArray(input.pageSources, "证据包 pageSources 无效");
  if (!Array.isArray(input.diagrams)) fail("证据包 diagrams 无效");
  const diagrams: ReaderPageEvidence["diagrams"] = [];
  for (const d of input.diagrams) {
    if (!isRecord(d) || typeof d.diagramId !== "string" || !d.diagramId || typeof d.caption !== "string") {
      fail("证据包 diagram 结构无效");
    }
    if (!Array.isArray(d.pins)) fail("证据包 diagram 缺少 pins");
    for (const pin of d.pins) {
      if (!isRecord(pin) || !isNonNegativeSafeInt(pin.pinIndex) || typeof pin.ref !== "string" || !pin.ref) {
        fail("证据包 diagram pin 无效");
      }
      const syms = assertStringArray(pin.symbols, "证据包 pin symbols 无效", (s) => s.length > 0);
      if (syms.length === 0) fail("证据包 pin symbols 不能为空");
    }
    diagrams.push(d as unknown as ReaderPageEvidence["diagrams"][number]);
  }
  if (!isRecord(input.entries)) fail("证据包 entries 无效");
  const entries: Record<string, EvidenceEntry> = {};
  for (const [k, val] of Object.entries(input.entries)) {
    if (!k) fail("证据包 entries 键名不能为空");
    entries[k] = validateEvidenceEntry(val);
  }
  return {
    version: 1,
    revision,
    pageId,
    pageSources,
    diagrams,
    entries,
  };
}
