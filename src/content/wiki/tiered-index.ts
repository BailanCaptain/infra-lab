/**
 * v2 Tiered Search Index codec & on-demand shard session:
 * - Tier-0 (`tier0-<rev>.json`): compact page tuples, relation edges, exact fieldLen/avgLen,
 *   and front-coded LEB128-varint anchored postings (`tf0 > 0 || tf1 > 0`) with true total DF.
 * - Tier-1 (`shard-00..3f-<rev>.json`): 64 FNV-1a buckets of front-coded LEB128-varint body
 *   postings (`tf2 > 0`), lossless for all CJK bigrams (including df=1) and CLI/env/knob symbols.
 *
 * Zero runtime dependency on `zod`, `yaml`, `unified`, or Node built-ins (runs identically in
 * browser Web Workers, Vite SSR, Node CLI, and server).
 */

import type { PageType, ReaderSearchIndex, Relation, RelationKind } from "./schema";
import {
  buildLookupMaps,
  collectQueryPostingTerms,
  deserializeSearchIndex,
  type FieldTf,
  type Hit,
  type Index,
  type PageIndex,
  type RetrieveOptions,
  retrieve,
  type SearchIndex,
  terms,
} from "./search-core";

export const SEARCH_SHARD_COUNT = 64;

const PAGE_TYPE_LIST: readonly PageType[] = ["concept", "feature", "param", "source", "pr"];
const DEFAULT_TYPE_DIRS = ["concepts", "concepts", "params", "sources", "sources"] as const;
const RELATION_KIND_LIST: readonly RelationKind[] = [
  "builds-on",
  "variant-of",
  "conflicts-with",
  "alternative-to",
];
const LEGACY_RELATED_CODE = 4;

const HEX64_RE = /^[a-f0-9]{64}$/;
const TWO_LETTER_ASCII_RE = /^[a-z]{2}$/;
const RAW_SHA256_ARTIFACT_RE = /^(?:sha256)?[0-9a-f]{64}$/;
const LINE_RANGE_ARTIFACT_RE = /^l\d{1,5}l\d{1,5}$/;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export type CompactPageTuple = readonly [
  id: string,
  typeCode: 0 | 1 | 2 | 3 | 4,
  title: string,
  summary: string,
  evidence: string,
  aliases?: readonly string[] | null | undefined,
  displayTitle?: string | null | undefined,
  fileTag?: string | null | undefined,
  legacyIds?: readonly string[] | null | undefined,
];

export interface Tier0SearchIndexPayload {
  readonly version: 2;
  readonly revision: string;
  readonly shardCount: 64;
  readonly pages: readonly CompactPageTuple[];
  /** Flat triples [fromIdx, toIdx, kindCode, ...]; kindCode 0..3 = RELATION_KINDS, 4 = legacy related */
  readonly rels: readonly number[];
  readonly fieldLen: readonly [number, number, number][];
  readonly avgLen: readonly [number, number, number];
  readonly anchoredPackedB64: string;
}

export interface Tier1SearchShardPayload {
  readonly version: 2;
  readonly revision: string;
  readonly bucket: number;
  readonly bodyPackedB64: string;
}

export interface EncodedTieredSearchIndex {
  readonly tier0: Tier0SearchIndexPayload;
  readonly shards: Readonly<Record<string, Tier1SearchShardPayload>>;
}

export interface TieredPageMeta {
  readonly id: string;
  readonly type: PageType;
}

export interface TieredProgressiveSnapshot {
  readonly hits: Hit[];
  readonly isComplete: boolean;
  readonly pagesMeta: ReadonlyArray<TieredPageMeta>;
}

/** Deterministic UTF-16 FNV-1a 32-bit bucket assignment in `0..63`. */
export function searchShardBucket(term: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < term.length; i++) {
    h ^= term.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) & (SEARCH_SHARD_COUNT - 1);
}

/** Two-character lowercase hex shard key (`"00"` .. `"3f"`). */
export function searchShardBucketHex(bucket: number): string {
  return (bucket & (SEARCH_SHARD_COUNT - 1)).toString(16).padStart(2, "0");
}

/**
 * Lossless dead-term filter for body-only terms (`tf0 === 0 && tf1 === 0`).
 * Never prunes any CJK bigram (including `df=1`) or CLI/env/knob/error-code identifier.
 */
export function shouldPruneBodyOnlyTerm(term: string): boolean {
  return (
    TWO_LETTER_ASCII_RE.test(term) || RAW_SHA256_ARTIFACT_RE.test(term) || LINE_RANGE_ARTIFACT_RE.test(term)
  );
}

function inferPageType(page: PageIndex, pageTypesById?: ReadonlyMap<string, PageType>): PageType {
  if (page.type) return page.type;
  const explicit = pageTypesById?.get(page.id);
  if (explicit) return explicit;
  if (page.file?.startsWith("params/")) return "param";
  if (page.file?.startsWith("sources/")) return "source";
  if (page.file?.startsWith("prs/")) return "pr";
  if (page.file?.startsWith("features/")) return "feature";
  return "concept";
}

class ByteWriter {
  private buf: Uint8Array;
  private len = 0;

  constructor(initialCapacity = 1024) {
    this.buf = new Uint8Array(initialCapacity);
  }

  private grow(extra: number): void {
    const needed = this.len + extra;
    if (needed <= this.buf.length) return;
    let nextCap = this.buf.length * 2;
    while (nextCap < needed) nextCap *= 2;
    const next = new Uint8Array(nextCap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  writeVarint(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Invalid varint value: ${String(value)}`);
    }
    this.grow(10);
    let v = value;
    while (v >= 0x80) {
      this.buf[this.len++] = (v % 0x80) | 0x80;
      v = Math.floor(v / 0x80);
    }
    this.buf[this.len++] = v;
  }

  writeBytes(bytes: Uint8Array): void {
    this.grow(bytes.length);
    this.buf.set(bytes, this.len);
    this.len += bytes.length;
  }

  toUint8Array(): Uint8Array {
    return this.buf.subarray(0, this.len);
  }
}

class ByteReader {
  private pos = 0;

  constructor(private readonly buf: Uint8Array) {}

  readVarint(): number {
    let result = 0;
    let multiplier = 1;
    let shiftCount = 0;
    while (this.pos < this.buf.length) {
      const byte = this.buf[this.pos++]!;
      result += (byte & 0x7f) * multiplier;
      if ((byte & 0x80) === 0) return result;
      multiplier *= 128;
      shiftCount++;
      if (shiftCount > 8) throw new Error("Varint overflow in search index stream");
    }
    throw new Error("Unexpected EOF reading varint in search index stream");
  }

  readBytes(length: number): Uint8Array {
    if (length < 0 || this.pos + length > this.buf.length) {
      throw new Error("Unexpected EOF reading byte slice in search index stream");
    }
    const slice = this.buf.subarray(this.pos, this.pos + length);
    this.pos += length;
    return slice;
  }

  get remaining(): number {
    return this.buf.length - this.pos;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const CHUNK = 0x2000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + CHUNK));
    chunks.push(String.fromCharCode(...sub));
  }
  return btoa(chunks.join(""));
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof b64 !== "string" || !b64) {
    throw new Error("Search index binary payload must be a non-empty base64 string");
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const diff = a[i]! - b[i]!;
    if (diff !== 0) return diff;
  }
  return a.length - b.length;
}

function sharedPrefixLen(prev: Uint8Array, curr: Uint8Array): number {
  const n = Math.min(prev.length, curr.length);
  let i = 0;
  while (i < n && prev[i] === curr[i]) i++;
  return i;
}

function isRuntimeIndex(input: SearchIndex | ReaderSearchIndex): input is SearchIndex {
  return input.postings instanceof Map;
}

interface BodyTermRecord {
  readonly term: string;
  readonly termBytes: Uint8Array;
  readonly entries: Array<{ readonly pageIdx: number; readonly tf2: number }>;
}

/**
 * Rebuild exact anchored (`tf0`, `tf1`) postings directly from Tier-0 compact page metadata
 * (~135 KB across 202 pages, <3 ms off-thread) so `tier0-<rev>.json` stays ~155 KB raw / ~53 KB gzip.
 */
function buildAnchoredPostingsFromPages(pages: readonly PageIndex[]): Map<string, Map<string, FieldTf>> {
  const postings = new Map<string, Map<string, FieldTf>>();
  for (const p of pages) {
    const titleField = [
      p.id,
      ...(p.legacyIds ?? []),
      p.title,
      ...(p.displayTitle && p.displayTitle !== p.title ? [p.displayTitle] : []),
      ...p.aliases,
    ].join(" ");
    const fields = [titleField, p.summary];
    for (let f = 0; f < 2; f++) {
      for (const t of terms(fields[f]!)) {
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
    }
  }
  return postings;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function encodeCompactPageTuple(
  page: PageIndex,
  pageTypesById?: ReadonlyMap<string, PageType>,
): CompactPageTuple {
  const type = inferPageType(page, pageTypesById);
  const typeCode = Math.max(0, PAGE_TYPE_LIST.indexOf(type)) as 0 | 1 | 2 | 3 | 4;
  const aliases = page.aliases.length > 0 ? [...page.aliases] : null;
  const displayTitle = page.displayTitle && page.displayTitle !== page.title ? page.displayTitle : null;
  const defaultFile = `${DEFAULT_TYPE_DIRS[typeCode]}/${page.id}.md`;
  const fileTag = page.file === undefined ? null : page.file === defaultFile ? "" : page.file;
  const legacyIds = page.legacyIds && page.legacyIds.length > 0 ? [...page.legacyIds] : null;

  const tuple: unknown[] = [page.id, typeCode, page.title, page.summary, page.evidence];
  if (legacyIds !== null) {
    tuple.push(aliases, displayTitle, fileTag, legacyIds);
  } else if (fileTag !== null) {
    tuple.push(aliases, displayTitle, fileTag);
  } else if (displayTitle !== null) {
    tuple.push(aliases, displayTitle);
  } else if (aliases !== null) {
    tuple.push(aliases);
  }
  return tuple as unknown as CompactPageTuple;
}

/**
 * Shared pure encoder for static Vite builds (`scripts/wiki/reader-plugin.ts`) and
 * live local API (`server/pages.ts`). Guarantees byte-identical Tier-0 + 64-shard payloads.
 */
export function encodeTieredSearchIndex(
  input: SearchIndex | ReaderSearchIndex,
  revision: string,
  pageTypesById?: ReadonlyMap<string, PageType>,
): EncodedTieredSearchIndex {
  if (!HEX64_RE.test(revision)) {
    throw new Error("检索索引 revision 格式非法");
  }
  const index: SearchIndex = isRuntimeIndex(input) ? input : deserializeSearchIndex(input);
  const pageIdxById = new Map(index.pages.map((p, idx) => [p.id, idx]));

  const pages: CompactPageTuple[] = index.pages.map((p) => encodeCompactPageTuple(p, pageTypesById));
  const rels: number[] = [];
  index.pages.forEach((p, fromIdx) => {
    for (const rel of p.relations ?? []) {
      const toIdx = pageIdxById.get(rel.to);
      if (toIdx === undefined) continue;
      const kindCode = RELATION_KIND_LIST.indexOf(rel.kind);
      if (kindCode < 0) continue;
      rels.push(fromIdx, toIdx, kindCode);
    }
    for (const targetId of p.related ?? []) {
      const toIdx = pageIdxById.get(targetId);
      if (toIdx === undefined) continue;
      rels.push(fromIdx, toIdx, LEGACY_RELATED_CODE);
    }
  });

  const fieldLen: [number, number, number][] = index.pages.map((p) => {
    const len = index.fieldLen.get(p.id) ?? [0, 0, 0];
    return [len[0], len[1], len[2]];
  });

  const anchoredPostings = buildAnchoredPostingsFromPages(index.pages);
  const sortedAnchoredTerms = [...anchoredPostings.keys()].sort(compareCodeUnits);
  const extraDfEntries: Array<{ readonly idx: number; readonly extraDf: number }> = [];
  for (let i = 0; i < sortedAnchoredTerms.length; i++) {
    const term = sortedAnchoredTerms[i]!;
    const anchoredDf = anchoredPostings.get(term)!.size;
    const totalDf = index.postings.get(term)?.size ?? anchoredDf;
    const extraDf = totalDf - anchoredDf;
    if (extraDf > 0) {
      extraDfEntries.push({ idx: i, extraDf });
    }
  }

  const anchoredWriter = new ByteWriter(Math.max(64, extraDfEntries.length * 3));
  anchoredWriter.writeVarint(extraDfEntries.length);
  let prevAnchoredIdx = -1;
  for (const e of extraDfEntries) {
    anchoredWriter.writeVarint(e.idx - prevAnchoredIdx - 1);
    anchoredWriter.writeVarint(e.extraDf - 1);
    prevAnchoredIdx = e.idx;
  }

  const shardBuckets: BodyTermRecord[][] = Array.from({ length: SEARCH_SHARD_COUNT }, () => []);

  for (const [term, byPage] of index.postings) {
    if (!term || byPage.size === 0) continue;
    const bodyEntries: Array<{ pageIdx: number; tf2: number }> = [];
    for (const [pageId, tf] of byPage) {
      const pageIdx = pageIdxById.get(pageId);
      if (pageIdx === undefined) continue;
      const tf2 = tf[2] ?? 0;
      if (tf2 > 0) bodyEntries.push({ pageIdx, tf2 });
    }
    if (bodyEntries.length > 0 && !TWO_LETTER_ASCII_RE.test(term)) {
      const hasAnchored = anchoredPostings.has(term);
      if (!hasAnchored && shouldPruneBodyOnlyTerm(term)) continue;
      bodyEntries.sort((a, b) => a.pageIdx - b.pageIdx);
      const termBytes = utf8Encoder.encode(term);
      shardBuckets[searchShardBucket(term)]!.push({ term, termBytes, entries: bodyEntries });
    }
  }

  const tier0: Tier0SearchIndexPayload = {
    version: 2,
    revision,
    shardCount: SEARCH_SHARD_COUNT,
    pages,
    rels,
    fieldLen,
    avgLen: [index.avgLen[0], index.avgLen[1], index.avgLen[2]],
    anchoredPackedB64: bytesToBase64(anchoredWriter.toUint8Array()),
  };

  const shards: Record<string, Tier1SearchShardPayload> = {};
  for (let b = 0; b < SEARCH_SHARD_COUNT; b++) {
    const list = shardBuckets[b]!;
    list.sort((a, c) => compareBytes(a.termBytes, c.termBytes));
    const writer = new ByteWriter(Math.max(256, list.length * 12));
    writer.writeVarint(list.length);
    let prevTerm: Uint8Array = new Uint8Array(0);
    for (const rec of list) {
      const shared = sharedPrefixLen(prevTerm, rec.termBytes);
      const suffix = rec.termBytes.subarray(shared);
      writer.writeVarint(shared);
      writer.writeVarint(suffix.length);
      writer.writeBytes(suffix);
      writer.writeVarint(rec.entries.length);
      let prevPageIdx = -1;
      for (const e of rec.entries) {
        const delta = e.pageIdx - prevPageIdx - 1;
        const multi = e.tf2 > 1 ? 1 : 0;
        writer.writeVarint(delta * 2 + multi);
        if (multi) writer.writeVarint(e.tf2 - 2);
        prevPageIdx = e.pageIdx;
      }
      prevTerm = rec.termBytes;
    }
    shards[searchShardBucketHex(b)] = {
      version: 2,
      revision,
      bucket: b,
      bodyPackedB64: bytesToBase64(writer.toUint8Array()),
    };
  }

  return { tier0, shards };
}

const validatedTier0 = new WeakSet<object>();
const validatedTier1 = new WeakSet<object>();

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

function isNonNegativeFinite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

function isOptionalStringArray(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (!Array.isArray(v)) return false;
  for (let i = 0; i < v.length; i++) {
    if (typeof v[i] !== "string" || !v[i]) return false;
  }
  return true;
}

export function validateTier0Envelope(input: unknown): Tier0SearchIndexPayload {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("分级检索索引格式非法：根节点必须为对象");
  }
  if (validatedTier0.has(input)) return input as Tier0SearchIndexPayload;
  const obj = input as Record<string, unknown>;
  if (obj.version !== 2) {
    throw new Error(`分级检索索引版本不受支持：${String(obj.version)}`);
  }
  if (typeof obj.revision !== "string" || !HEX64_RE.test(obj.revision)) {
    throw new Error("分级检索索引 revision 格式非法");
  }
  if (obj.shardCount !== SEARCH_SHARD_COUNT) {
    throw new Error(`分级检索索引分片数不受支持：${String(obj.shardCount)}`);
  }
  if (!Array.isArray(obj.pages)) {
    throw new Error("分级检索索引 pages 必须为数组");
  }
  if (!Array.isArray(obj.rels) || obj.rels.length % 3 !== 0) {
    throw new Error("分级检索索引 rels 格式非法");
  }
  if (!Array.isArray(obj.fieldLen) || obj.fieldLen.length !== obj.pages.length) {
    throw new Error("分级检索索引字段长度与页面数不一致");
  }
  if (
    !Array.isArray(obj.avgLen) ||
    obj.avgLen.length !== 3 ||
    !isNonNegativeFinite(obj.avgLen[0]) ||
    !isNonNegativeFinite(obj.avgLen[1]) ||
    !isNonNegativeFinite(obj.avgLen[2])
  ) {
    throw new Error("分级检索索引 avgLen 格式非法");
  }
  if (typeof obj.anchoredPackedB64 !== "string" || !obj.anchoredPackedB64) {
    throw new Error("分级检索索引 anchoredPackedB64 格式非法");
  }
  for (let i = 0; i < obj.pages.length; i++) {
    const tuple = obj.pages[i];
    if (
      !Array.isArray(tuple) ||
      tuple.length < 5 ||
      tuple.length > 9 ||
      typeof tuple[0] !== "string" ||
      !tuple[0] ||
      !isNonNegativeInt(tuple[1]) ||
      tuple[1] >= PAGE_TYPE_LIST.length ||
      typeof tuple[2] !== "string" ||
      !tuple[2] ||
      typeof tuple[3] !== "string" ||
      typeof tuple[4] !== "string" ||
      !tuple[4] ||
      !isOptionalStringArray(tuple[5]) ||
      (tuple[6] !== undefined && tuple[6] !== null && (typeof tuple[6] !== "string" || !tuple[6])) ||
      (tuple[7] !== undefined && tuple[7] !== null && typeof tuple[7] !== "string") ||
      !isOptionalStringArray(tuple[8])
    ) {
      throw new Error(`分级检索索引第 ${i} 项页面元组非法`);
    }
    const len = obj.fieldLen[i];
    if (
      !Array.isArray(len) ||
      len.length !== 3 ||
      !isNonNegativeInt(len[0]) ||
      !isNonNegativeInt(len[1]) ||
      !isNonNegativeInt(len[2])
    ) {
      throw new Error(`分级检索索引第 ${i} 项 fieldLen 非法`);
    }
  }
  validatedTier0.add(input);
  return input as Tier0SearchIndexPayload;
}

export function validateTier1ShardEnvelope(input: unknown, expectedBucket?: number): Tier1SearchShardPayload {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("检索分片格式非法：根节点必须为对象");
  }
  if (validatedTier1.has(input)) {
    const cached = input as Tier1SearchShardPayload;
    if (expectedBucket !== undefined && cached.bucket !== expectedBucket) {
      throw new Error(`检索分片桶号不匹配：期望 ${expectedBucket}，实际 ${cached.bucket}`);
    }
    return cached;
  }
  const obj = input as Record<string, unknown>;
  if (obj.version !== 2) {
    throw new Error(`检索分片版本不受支持：${String(obj.version)}`);
  }
  if (typeof obj.revision !== "string" || !HEX64_RE.test(obj.revision)) {
    throw new Error("检索分片 revision 格式非法");
  }
  if (!isNonNegativeInt(obj.bucket) || obj.bucket >= SEARCH_SHARD_COUNT) {
    throw new Error(`检索分片桶号越界：${String(obj.bucket)}`);
  }
  if (expectedBucket !== undefined && obj.bucket !== expectedBucket) {
    throw new Error(`检索分片桶号不匹配：期望 ${expectedBucket}，实际 ${obj.bucket}`);
  }
  if (typeof obj.bodyPackedB64 !== "string" || !obj.bodyPackedB64) {
    throw new Error("检索分片 bodyPackedB64 格式非法");
  }
  validatedTier1.add(input);
  return input as Tier1SearchShardPayload;
}

export function decodeTier0Index(input: unknown): Index {
  const payload = validateTier0Envelope(input);
  const pages: PageIndex[] = payload.pages.map((tuple) => {
    const id = tuple[0];
    const typeCode = tuple[1];
    const type = PAGE_TYPE_LIST[typeCode]!;
    const title = tuple[2];
    const summary = tuple[3];
    const evidence = tuple[4];
    const aliases = Array.isArray(tuple[5]) ? [...tuple[5]] : [];
    const displayTitle = typeof tuple[6] === "string" ? tuple[6] : undefined;
    const fileTag = tuple[7];
    const file =
      fileTag === ""
        ? `${DEFAULT_TYPE_DIRS[typeCode]}/${id}.md`
        : typeof fileTag === "string"
          ? fileTag
          : undefined;
    const legacyIds = Array.isArray(tuple[8]) ? [...tuple[8]] : undefined;
    return {
      id,
      type,
      ...(file !== undefined ? { file } : {}),
      ...(legacyIds ? { legacyIds } : {}),
      title,
      ...(displayTitle ? { displayTitle } : {}),
      aliases,
      summary,
      chapters: [],
      evidence,
      relations: [],
      related: [],
      text: "",
    };
  });

  const pageCount = pages.length;
  for (let i = 0; i < payload.rels.length; i += 3) {
    const fromIdx = payload.rels[i]!;
    const toIdx = payload.rels[i + 1]!;
    const kindCode = payload.rels[i + 2]!;
    if (
      !isNonNegativeInt(fromIdx) ||
      !isNonNegativeInt(toIdx) ||
      fromIdx >= pageCount ||
      toIdx >= pageCount
    ) {
      throw new Error("分级检索索引 rels 指向越界页面下标");
    }
    const fromPage = pages[fromIdx]!;
    const toPage = pages[toIdx]!;
    if (kindCode === LEGACY_RELATED_CODE) {
      fromPage.related!.push(toPage.id);
    } else {
      const kind = RELATION_KIND_LIST[kindCode];
      if (!kind) throw new Error(`分级检索索引 rels 关系类型非法：${String(kindCode)}`);
      (fromPage.relations as Relation[]).push({ to: toPage.id, kind, note: "-" });
    }
  }

  const fieldLen = new Map<string, FieldTf>();
  pages.forEach((p, idx) => {
    const len = payload.fieldLen[idx]!;
    fieldLen.set(p.id, [len[0], len[1], len[2]]);
  });

  const postings = buildAnchoredPostingsFromPages(pages);
  // Default Array.prototype.sort() compares strings by UTF-16 code units — bit-identical to
  // compareCodeUnits while using V8's fast native string sort path.
  const sortedAnchoredTerms = [...postings.keys()].sort();
  const docFreq = new Map<string, number>();
  for (const [term, byPage] of postings) {
    docFreq.set(term, byPage.size);
  }

  const reader = new ByteReader(base64ToBytes(payload.anchoredPackedB64));
  const extraCount = reader.readVarint();
  let prevAnchoredIdx = -1;
  for (let i = 0; i < extraCount; i++) {
    const delta = reader.readVarint();
    const extraDf = reader.readVarint() + 1;
    const termIdx = prevAnchoredIdx + 1 + delta;
    if (termIdx < 0 || termIdx >= sortedAnchoredTerms.length) {
      throw new Error("分级检索索引 Tier-0 DF 表下标越界");
    }
    const term = sortedAnchoredTerms[termIdx]!;
    docFreq.set(term, (docFreq.get(term) ?? 0) + extraDf);
    prevAnchoredIdx = termIdx;
  }
  if (reader.remaining !== 0) {
    throw new Error("分级检索索引 Tier-0 二进制流存在尾随脏字节");
  }

  return {
    pages,
    ...buildLookupMaps(pages),
    postings,
    docFreq,
    fieldLen,
    avgLen: [payload.avgLen[0], payload.avgLen[1], payload.avgLen[2]],
  };
}

export function mergeTier1Shard(index: Index, input: unknown, expectedBucket?: number): void {
  const shard = validateTier1ShardEnvelope(input, expectedBucket);
  const pageCount = index.pages.length;
  const reader = new ByteReader(base64ToBytes(shard.bodyPackedB64));
  const termCount = reader.readVarint();
  let prevTermBytes = new Uint8Array(0);
  for (let i = 0; i < termCount; i++) {
    const shared = reader.readVarint();
    const suffixLen = reader.readVarint();
    if (shared > prevTermBytes.length) {
      throw new Error(`检索分片 ${shard.bucket} 前缀长度越界`);
    }
    const suffix = reader.readBytes(suffixLen);
    const termBytes = new Uint8Array(shared + suffixLen);
    if (shared > 0) termBytes.set(prevTermBytes.subarray(0, shared), 0);
    termBytes.set(suffix, shared);
    const term = utf8Decoder.decode(termBytes);
    const postingCount = reader.readVarint();
    let byPage = index.postings.get(term);
    if (!byPage) {
      byPage = new Map();
      index.postings.set(term, byPage);
    }
    let prevPageIdx = -1;
    for (let j = 0; j < postingCount; j++) {
      const code = reader.readVarint();
      const multi = code & 1;
      const delta = Math.floor(code / 2);
      const pageIdx = prevPageIdx + 1 + delta;
      if (pageIdx < 0 || pageIdx >= pageCount) {
        throw new Error(`检索分片 ${shard.bucket} 词项 ${term} 指向越界页面下标`);
      }
      const tf2 = multi !== 0 ? reader.readVarint() + 2 : 1;
      const pageId = index.pages[pageIdx]!.id;
      const existing = byPage.get(pageId);
      if (existing) {
        existing[2] = tf2;
      } else {
        byPage.set(pageId, [0, 0, tf2]);
      }
      prevPageIdx = pageIdx;
    }
    prevTermBytes = termBytes;
  }
  if (reader.remaining !== 0) {
    throw new Error(`检索分片 ${shard.bucket} 二进制流存在尾随脏字节`);
  }
}

export interface TieredIndexSession {
  readonly revision: string | undefined;
  ensureTier0(): Promise<Index>;
  ensureShardsForQuery(query: string): Promise<{ index: Index; fetchedShards: number }>;
  retrieveProgressive(
    query: string,
    opts?: RetrieveOptions & {
      readonly onTier0?: ((snap: TieredProgressiveSnapshot) => void) | undefined;
    },
  ): Promise<Hit[]>;
  retrieve(query: string, opts?: RetrieveOptions): Promise<Hit[]>;
  getPagesMeta(): ReadonlyArray<TieredPageMeta>;
  getLoadedShardCount(): number;
}

export function createTieredIndexSession(opts: {
  readonly expectedRevision?: string | undefined;
  readonly fallbackRevision?: string | undefined;
  readonly loadTier0: () => Promise<unknown>;
  readonly loadShard: (bucketHex: string) => Promise<unknown>;
}): TieredIndexSession {
  let activeRevision = opts.expectedRevision;
  let index: Index | undefined;
  let pagesMeta: TieredPageMeta[] = [];
  let tier0Inflight: Promise<Index> | undefined;
  const loadedBuckets = new Set<string>();
  const shardInflight = new Map<string, Promise<void>>();

  const ensureTier0 = (): Promise<Index> => {
    if (index) return Promise.resolve(index);
    if (tier0Inflight) return tier0Inflight;
    tier0Inflight = opts
      .loadTier0()
      .then((raw) => {
        const parsed = validateTier0Envelope(raw);
        const acceptable =
          !activeRevision ||
          parsed.revision === activeRevision ||
          (opts.fallbackRevision !== undefined && parsed.revision === opts.fallbackRevision);
        if (!acceptable) {
          throw new Error("检索索引版本与目录不一致，请刷新知识库。");
        }
        activeRevision = parsed.revision;
        const decoded = decodeTier0Index(parsed);
        index = decoded;
        pagesMeta = decoded.pages.map((p) => ({ id: p.id, type: p.type ?? "concept" }));
        return decoded;
      })
      .finally(() => {
        tier0Inflight = undefined;
      });
    return tier0Inflight;
  };

  const ensureBucket = (targetIndex: Index, hex: string): Promise<void> => {
    if (loadedBuckets.has(hex)) return Promise.resolve();
    const existing = shardInflight.get(hex);
    if (existing) return existing;
    const expectedBucket = Number.parseInt(hex, 16);
    const task = opts
      .loadShard(hex)
      .then((raw) => {
        const parsed = validateTier1ShardEnvelope(raw, expectedBucket);
        if (activeRevision && parsed.revision !== activeRevision) {
          throw new Error("检索索引版本与目录不一致，请刷新知识库。");
        }
        mergeTier1Shard(targetIndex, parsed, expectedBucket);
        loadedBuckets.add(hex);
      })
      .finally(() => {
        shardInflight.delete(hex);
      });
    shardInflight.set(hex, task);
    return task;
  };

  const getMissingBuckets = (query: string, targetIndex?: Index): string[] => {
    const buckets = new Set<string>();
    for (const term of collectQueryPostingTerms(query, targetIndex)) {
      const hex = searchShardBucketHex(searchShardBucket(term));
      if (!loadedBuckets.has(hex)) buckets.add(hex);
    }
    return [...buckets];
  };

  const loadMissingShards = async (
    idx: Index,
    missing: readonly string[],
  ): Promise<{ readonly fetchedShards: number; readonly firstError: unknown }> => {
    if (missing.length === 0) return { fetchedShards: 0, firstError: undefined };
    const settled = await Promise.allSettled(missing.map((hex) => ensureBucket(idx, hex)));
    let fetchedShards = 0;
    let firstError: unknown;
    for (const result of settled) {
      if (result.status === "fulfilled") {
        fetchedShards++;
      } else if (firstError === undefined) {
        firstError = result.reason;
      }
    }
    return { fetchedShards, firstError };
  };

  const ensureShardsForQuery = async (query: string): Promise<{ index: Index; fetchedShards: number }> => {
    const idx = await ensureTier0();
    const missing = getMissingBuckets(query, idx);
    const { fetchedShards, firstError } = await loadMissingShards(idx, missing);
    if (missing.length > 0 && firstError !== undefined && retrieve(query, idx).length === 0) {
      throw firstError;
    }
    return { index: idx, fetchedShards };
  };

  return {
    get revision() {
      return activeRevision;
    },
    ensureTier0,
    ensureShardsForQuery,
    async retrieveProgressive(query, retrieveOpts) {
      const idx = await ensureTier0();
      const missing = getMissingBuckets(query, idx);
      if (missing.length === 0) {
        const hits = retrieve(query, idx, retrieveOpts);
        retrieveOpts?.onTier0?.({ hits, isComplete: true, pagesMeta });
        return hits;
      }
      if (retrieveOpts?.onTier0) {
        const tier0Hits = retrieve(query, idx, retrieveOpts);
        retrieveOpts.onTier0({ hits: tier0Hits, isComplete: false, pagesMeta });
      }
      const { firstError } = await loadMissingShards(idx, missing);
      const finalHits = retrieve(query, idx, retrieveOpts);
      if (firstError !== undefined && finalHits.length === 0) {
        throw firstError;
      }
      return finalHits;
    },
    async retrieve(query, retrieveOpts) {
      const idx = await ensureTier0();
      const missing = getMissingBuckets(query, idx);
      const { firstError } = await loadMissingShards(idx, missing);
      const finalHits = retrieve(query, idx, retrieveOpts);
      if (firstError !== undefined && finalHits.length === 0) {
        throw firstError;
      }
      return finalHits;
    },
    getPagesMeta: () => pagesMeta,
    getLoadedShardCount: () => loadedBuckets.size,
  };
}
