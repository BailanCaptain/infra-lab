/**
 * Pure Zod-free wiki identifiers, reference parsers, canonical ID resolvers, and structural types.
 * Shared by `AppShell`, `HomePage`, `WikiPage`, `links.ts`, `readingProgressStore.ts`, and `reader-store.ts`
 * so static browser routes never pull the ~55 KB Zod runtime into their bundles.
 */
import type { PackedHastNode } from "./hast-pack";

export const PAGE_TYPES = ["concept", "feature", "param", "source", "pr"] as const;
export const PAGE_ORIGINS = ["seed", "drop", "chat", "pr", "gap", "direct"] as const;
export type PageType = (typeof PAGE_TYPES)[number];
export type PageOrigin = (typeof PAGE_ORIGINS)[number];

export const EVIDENCE_LEVELS = ["S", "C", "D", "A", "I", "M", "!"] as const;
export type EvidenceLevel = (typeof EVIDENCE_LEVELS)[number];

export const TOC_PART_IDS = [
  "models",
  "inference",
  "execution",
  "hardware",
  "distributed",
  "disaggregation",
  "onboarding",
  "performance",
  "cases",
  "rfork",
  "params",
  "references",
] as const;
export type TocPartId = (typeof TOC_PART_IDS)[number];

export interface TocPlacement {
  part: TocPartId;
  section: string;
}

export const RELATION_KINDS = ["builds-on", "variant-of", "conflicts-with", "alternative-to"] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

export const INVERSE_KIND: Record<RelationKind, string> = {
  "builds-on": "enables",
  "variant-of": "has-variant",
  "conflicts-with": "conflicts-with",
  "alternative-to": "alternative-to",
};

export const SYMMETRIC_KINDS: readonly RelationKind[] = ["conflicts-with", "alternative-to"];

export function isSymmetric(kind: string): boolean {
  return (SYMMETRIC_KINDS as readonly string[]).includes(kind);
}

export const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** repo@commit:path#L起-L止（行号可省略） */
export const REPO_REF_RE = /^([a-z0-9][a-z0-9-]*)@([0-9a-f]{7,40}):([^\s#]+)(?:#L(\d+)(?:-L(\d+))?)?$/;
export const URL_RE = /^https?:\/\/\S+$/;
/** Engine-owned immutable excerpt files, relative to wiki/. */
export const RAW_SNAPSHOT_RE = /^raw\/sha256-([a-f0-9]{64})\.md$/;
export const REVISION_HEX_RE = /^[a-f0-9]{64}$/;

export interface RawRef {
  path: string;
  lineStart: number;
  lineEnd: number;
}

/** Only content-addressed wiki files, never arbitrary local paths. */
export function parseRawRef(ref: string): RawRef | null {
  const match = /^raw:([^#]+)#L([1-9]\d*)(?:-L([1-9]\d*))?$/.exec(ref);
  if (!match || !RAW_SNAPSHOT_RE.test(`raw/${match[1]}`)) return null;
  const lineStart = Number(match[2]);
  const lineEnd = Number(match[3] ?? match[2]);
  if (!Number.isSafeInteger(lineStart) || !Number.isSafeInteger(lineEnd) || lineEnd < lineStart) return null;
  return { path: `raw/${match[1]}`, lineStart, lineEnd };
}

export function rawSourceHref(ref: string): string | null {
  const parsed = parseRawRef(ref);
  if (!parsed) return null;
  const hash = RAW_SNAPSHOT_RE.exec(parsed.path)?.[1];
  if (!hash) return null;
  const lines =
    parsed.lineStart === parsed.lineEnd ? `${parsed.lineStart}` : `${parsed.lineStart}-${parsed.lineEnd}`;
  return `./wiki-raw/sha256-${hash}.html?lines=${lines}#L${parsed.lineStart}`;
}

export function parseInlineRawLinkTarget(href: string): RawRef | null {
  if (!href.startsWith("raw:") && !href.startsWith("../raw/")) return null;
  const canonical = href.startsWith("../raw/") ? `raw:${href.slice("../raw/".length)}` : href;
  const withLines = /^raw:sha256-[a-f0-9]{64}\.md$/.test(canonical) ? `${canonical}#L1` : canonical;
  return parseRawRef(withLines);
}

export function inlineRawSourceHref(ref: string): string | null {
  const parsed = parseInlineRawLinkTarget(ref);
  if (!parsed) return null;
  const hash = RAW_SNAPSHOT_RE.exec(parsed.path)?.[1];
  if (!hash) return null;
  const lines =
    parsed.lineStart === parsed.lineEnd ? `${parsed.lineStart}` : `${parsed.lineStart}-${parsed.lineEnd}`;
  return `./wiki-raw/sha256-${hash}.html?lines=${lines}#L${parsed.lineStart}`;
}

export function isSourceRef(s: string): boolean {
  return REPO_REF_RE.test(s) || URL_RE.test(s) || parseRawRef(s) !== null;
}

export interface RepoRef {
  repo: string;
  commit: string;
  path: string;
  lineStart?: number;
  lineEnd?: number;
}

export function parseRepoRef(ref: string): RepoRef | null {
  const m = REPO_REF_RE.exec(ref);
  if (!m) return null;
  const out: RepoRef = { repo: m[1] ?? "", commit: m[2] ?? "", path: m[3] ?? "" };
  if (m[4] !== undefined) out.lineStart = Number(m[4]);
  if (m[5] !== undefined) out.lineEnd = Number(m[5]);
  return out;
}

export interface Relation {
  to: string;
  kind: RelationKind;
  note: string;
}

export interface Backlink {
  from: string;
  kind: string;
  note: string;
}

export interface PageFrontmatter {
  toc?: TocPlacement | undefined;
  id: string;
  legacyIds?: string[] | undefined;
  legacyAnchors?: Record<string, string> | undefined;
  title: string;
  shortTitle?: string | undefined;
  type: PageType;
  origin: PageOrigin;
  summary: string;
  aliases: string[];
  chapters: string[];
  order: number;
  prerequisites: string[];
  sources: string[];
  verified: string[];
  evidence: EvidenceLevel;
  rawSources?: string[] | undefined;
  relations: Relation[];
  related: string[];
  contradicts: string[];
  updated: string;
}

export interface RegistryEntry extends PageFrontmatter {
  file: string;
  displayTitle?: string | undefined;
  backlinks: Backlink[];
}

export interface SkippedPage {
  id: string;
  file: string;
  reason: string;
}

export type CompiledNode = {
  type: string;
  tagName?: string | undefined;
  value?: string | undefined;
  properties?: Record<string, unknown> | undefined;
  children?: CompiledNode[] | undefined;
};

export interface ReaderPage {
  revision: string;
  file: string;
  text: string;
  compiled?: CompiledNode | undefined;
  packedCompiled?: PackedHastNode | undefined;
  legacyAnchors?: Record<string, string> | undefined;
  sources?: string[] | undefined;
  rawSources?: string[] | undefined;
  relations?: Relation[] | undefined;
  backlinks?: Backlink[] | undefined;
  diagrams: { id: string; svg: string }[];
}

export interface WikiGraphEdge {
  from: string;
  to: string;
  kind: RelationKind;
  note: string;
}

export interface ReaderGraph {
  revision: string;
  edges: WikiGraphEdge[];
}

export type LegacyIdConflictKind =
  | "self-legacy-id"
  | "dup-self-legacy-id"
  | "legacy-matches-canonical"
  | "dup-legacy-id";

export interface LegacyIdConflict {
  kind: LegacyIdConflictKind;
  legacyId: string;
  pageId: string;
  file?: string | undefined;
  otherPageId: string;
  otherFile?: string | undefined;
}

export function formatLegacyIdConflict(conflict: LegacyIdConflict): string {
  const ownerLabel = conflict.otherFile ?? conflict.otherPageId;
  switch (conflict.kind) {
    case "self-legacy-id":
      return `legacyIds 不能包含当前页自身的规范 id「${conflict.legacyId}」`;
    case "dup-self-legacy-id":
      return `legacyIds 内重复声明了「${conflict.legacyId}」`;
    case "legacy-matches-canonical":
      return `legacyIds「${conflict.legacyId}」与其他页规范 id（${ownerLabel}）冲突`;
    case "dup-legacy-id":
      return `legacyIds「${conflict.legacyId}」已被 ${ownerLabel} 占用`;
  }
}

export function collectLegacyIdConflicts(
  pages: readonly { id: string; file?: string | undefined; legacyIds?: readonly string[] | undefined }[],
  reservedCanonical: readonly { id: string; file?: string | undefined }[] = [],
): LegacyIdConflict[] {
  const conflicts: LegacyIdConflict[] = [];
  const canonicalById = new Map<string, { id: string; file?: string | undefined }>();
  for (const page of pages) {
    if (!canonicalById.has(page.id)) canonicalById.set(page.id, page);
  }
  for (const reserved of reservedCanonical) {
    if (!canonicalById.has(reserved.id)) canonicalById.set(reserved.id, reserved);
  }
  const legacyOwnerById = new Map<string, { id: string; file?: string | undefined }>();
  for (const page of pages) {
    const seenInPage = new Set<string>();
    for (const legacyId of page.legacyIds ?? []) {
      if (legacyId === page.id) {
        conflicts.push({
          kind: "self-legacy-id",
          legacyId,
          pageId: page.id,
          file: page.file,
          otherPageId: page.id,
          otherFile: page.file,
        });
        continue;
      }
      if (seenInPage.has(legacyId)) {
        conflicts.push({
          kind: "dup-self-legacy-id",
          legacyId,
          pageId: page.id,
          file: page.file,
          otherPageId: page.id,
          otherFile: page.file,
        });
        continue;
      }
      seenInPage.add(legacyId);
      const canonicalOwner = canonicalById.get(legacyId);
      if (canonicalOwner) {
        conflicts.push({
          kind: "legacy-matches-canonical",
          legacyId,
          pageId: page.id,
          file: page.file,
          otherPageId: canonicalOwner.id,
          otherFile: canonicalOwner.file,
        });
        continue;
      }
      const prevOwner = legacyOwnerById.get(legacyId);
      if (prevOwner) {
        conflicts.push({
          kind: "dup-legacy-id",
          legacyId,
          pageId: page.id,
          file: page.file,
          otherPageId: prevOwner.id,
          otherFile: prevOwner.file,
        });
        continue;
      }
      legacyOwnerById.set(legacyId, page);
    }
  }
  return conflicts;
}

export function resolveCanonicalPageId(
  pages: readonly Pick<RegistryEntry, "id" | "legacyIds">[],
  rawId: string,
  skippedIds?: ReadonlySet<string>,
): string | undefined {
  if (!rawId || skippedIds?.has(rawId)) return undefined;
  for (const page of pages) {
    if (page.id === rawId) return page.id;
  }
  for (const page of pages) {
    if (page.legacyIds?.includes(rawId)) return page.id;
  }
  return undefined;
}

export function extractReaderGraph(
  revision: string,
  pages: readonly Pick<RegistryEntry, "id" | "relations">[],
): ReaderGraph {
  const edges: WikiGraphEdge[] = [];
  for (const page of pages) {
    for (const rel of page.relations) {
      edges.push({
        from: page.id,
        to: rel.to,
        kind: rel.kind,
        note: rel.note,
      });
    }
  }
  return { revision, edges };
}
