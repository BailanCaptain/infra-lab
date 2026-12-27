import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pageDisplayTitle } from "../../../src/content/wiki/param-display";
import { resolveCanonicalPageId } from "../../../src/content/wiki/refs";
import type { RegistryEntry } from "../../../src/content/wiki/schema";
import {
  buildIndexFromComposedPages,
  collectQueryPostingTerms,
  type Index,
  retrieve,
} from "../../../src/content/wiki/search-core";
import {
  decodeTier0Index,
  mergeTier1Shard,
  searchShardBucket,
  searchShardBucketHex,
} from "../../../src/content/wiki/tiered-index";
import { buildEnglishSummary, extractAsciiAliases } from "./english-meta";

export type AgentPage = RegistryEntry & {
  text: string;
  indexText?: string | undefined;
  asciiAliases?: string[] | undefined;
  enSummary?: string | undefined;
};

export interface AgentHit {
  id: string;
  title: string;
  summary: string;
  asciiAliases: string[];
  enSummary: string;
  /** Repo-relative path (e.g. wiki/concepts/kv-cache.md) */
  file: string;
  evidence: string;
  /** Versions explicitly verified against upstream commits; omitted versions are unverified. */
  verified: string[];
  how?: string;
  via?: string;
}

export interface AgentEdge {
  id: string;
  title: string;
  kind: string;
  note: string;
  /** out = declared by this page; in = derived backlink from another page */
  direction: "out" | "in";
}

export interface AgentWiki {
  search: (query: string, limit?: number) => AgentHit[];
  getPage: (id: string) => (AgentHit & { text: string }) | undefined;
  neighbors: (id: string) => AgentEdge[] | undefined;
}

export type AgentWikiSource = AgentWiki | (() => AgentWiki);

export interface SnapshotWikiPageRecord {
  readonly id: string;
  readonly type: RegistryEntry["type"];
  readonly title: string;
  readonly displayTitle?: string | undefined;
  readonly summary: string;
  readonly aliases: readonly string[];
  readonly asciiAliases: readonly string[];
  readonly enSummary: string;
  readonly chapters: readonly string[];
  readonly evidence: RegistryEntry["evidence"];
  readonly verified: readonly string[];
  readonly file: string;
  readonly legacyIds?: string[] | undefined;
  readonly relations: RegistryEntry["relations"];
  readonly backlinks: RegistryEntry["backlinks"];
  readonly text: string;
}

export interface WikiSnapshotPayload {
  readonly version: 1;
  readonly revision: string;
  readonly pageCount: number;
  readonly pages: readonly SnapshotWikiPageRecord[];
}

export function buildAgentHit(p: {
  id: string;
  type?: string | undefined;
  title: string;
  displayTitle?: string | undefined;
  summary: string;
  aliases?: readonly string[] | undefined;
  asciiAliases?: readonly string[] | undefined;
  enSummary?: string | undefined;
  chapters?: readonly string[] | undefined;
  file: string;
  evidence: string;
  verified?: readonly string[] | undefined;
}): AgentHit {
  const asciiAliases = p.asciiAliases ? [...p.asciiAliases] : extractAsciiAliases(p);
  const enSummary = p.enSummary ?? buildEnglishSummary(p, asciiAliases);
  return {
    id: p.id,
    title: pageDisplayTitle(p),
    summary: p.summary,
    asciiAliases,
    enSummary,
    file: p.file.startsWith("wiki/") ? p.file : `wiki/${p.file}`,
    evidence: p.evidence,
    verified: [...(p.verified ?? [])],
  };
}

export function makeAgentWiki(pages: AgentPage[]): AgentWiki {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const index = buildIndexFromComposedPages(
    pages.map((p) => ({ ...p, text: p.indexText !== undefined ? p.indexText : p.text })),
  );
  const resolvePage = (rawId: string): AgentPage | undefined => {
    const trimmed = rawId.trim();
    if (!trimmed) return undefined;
    const canonical = resolveCanonicalPageId(pages, trimmed);
    return canonical ? byId.get(canonical) : byId.get(trimmed);
  };
  const titleOf = (id: string) => {
    const target = resolvePage(id);
    return target ? pageDisplayTitle(target) : id;
  };
  return {
    search: (query, limit = 5) => {
      const budget = Math.max(1, Math.min(50, Math.trunc(limit)));
      return retrieve(query, index, { limit: budget, expand: true })
        .slice(0, budget)
        .flatMap((h) => {
          const page = byId.get(h.id);
          return page ? [{ ...buildAgentHit(page), how: h.how, ...(h.via ? { via: h.via } : {}) }] : [];
        });
    },
    getPage: (id) => {
      const page = resolvePage(id);
      return page ? { ...buildAgentHit(page), text: page.text } : undefined;
    },
    neighbors: (id) => {
      const page = resolvePage(id);
      if (!page) return undefined;
      return [
        ...page.relations.map((r) => ({
          id: r.to,
          title: titleOf(r.to),
          kind: r.kind,
          note: r.note,
          direction: "out" as const,
        })),
        ...page.backlinks.map((b) => ({
          id: b.from,
          title: titleOf(b.from),
          kind: b.kind,
          note: b.note,
          direction: "in" as const,
        })),
      ];
    },
  };
}

/**
 * Standalone zero-clone Wiki reader backed by pre-composed `wiki.snapshot.json` and
 * tiered search shards (`search/tier0.json` + `search/shards/<00..3f>.json`).
 * Lazy-loads only the files touched by the invoked tool; pure simulation tools touch zero wiki files.
 */
export function createSnapshotAgentWiki(dataDir: string): AgentWiki {
  const snapshotPath = join(dataDir, "wiki.snapshot.json");
  const tier0Path = join(dataDir, "search", "tier0.json");
  const shardsDir = join(dataDir, "search", "shards");

  let snapshotCache: {
    pages: readonly SnapshotWikiPageRecord[];
    byId: Map<string, SnapshotWikiPageRecord>;
  } | null = null;
  let tieredIndex: Index | null = null;
  const loadedBuckets = new Set<string>();

  const loadSnapshot = () => {
    if (snapshotCache) return snapshotCache;
    if (!existsSync(snapshotPath)) {
      throw new Error(`Missing bundled wiki snapshot at ${snapshotPath}`);
    }
    const parsed = JSON.parse(readFileSync(snapshotPath, "utf8")) as WikiSnapshotPayload;
    const byId = new Map(parsed.pages.map((p) => [p.id, p]));
    snapshotCache = { pages: parsed.pages, byId };
    return snapshotCache;
  };

  const ensureTieredIndex = (): Index => {
    if (tieredIndex) return tieredIndex;
    if (!existsSync(tier0Path)) {
      const { pages } = loadSnapshot();
      tieredIndex = buildIndexFromComposedPages(
        pages.map((p) => ({
          id: p.id,
          type: p.type,
          file: p.file,
          legacyIds: p.legacyIds,
          title: p.title,
          displayTitle: p.displayTitle,
          aliases: [...p.aliases],
          summary: p.summary,
          chapters: [...p.chapters],
          evidence: p.evidence,
          relations: p.relations,
          text: p.text,
        })),
      );
      return tieredIndex;
    }
    tieredIndex = decodeTier0Index(JSON.parse(readFileSync(tier0Path, "utf8")));
    return tieredIndex;
  };

  const loadMissingShardsSync = (index: Index, query: string): void => {
    if (!existsSync(shardsDir)) return;
    for (const term of collectQueryPostingTerms(query, index)) {
      const bucket = searchShardBucket(term);
      const hex = searchShardBucketHex(bucket);
      if (loadedBuckets.has(hex)) continue;
      const shardFile = join(shardsDir, `${hex}.json`);
      if (existsSync(shardFile)) {
        mergeTier1Shard(index, JSON.parse(readFileSync(shardFile, "utf8")), bucket);
      }
      loadedBuckets.add(hex);
    }
  };

  const resolvePage = (rawId: string): SnapshotWikiPageRecord | undefined => {
    const trimmed = rawId.trim();
    if (!trimmed) return undefined;
    const { pages, byId } = loadSnapshot();
    const canonical = resolveCanonicalPageId(pages, trimmed);
    return canonical ? byId.get(canonical) : byId.get(trimmed);
  };

  const titleOf = (id: string) => {
    const target = resolvePage(id);
    return target ? pageDisplayTitle(target) : id;
  };

  return {
    search: (query, limit = 5) => {
      const budget = Math.max(1, Math.min(50, Math.trunc(limit)));
      const index = ensureTieredIndex();
      loadMissingShardsSync(index, query);
      const hits = retrieve(query, index, { limit: budget, expand: true }).slice(0, budget);
      const { byId } = loadSnapshot();
      return hits.flatMap((h) => {
        const page = byId.get(h.id);
        return page ? [{ ...buildAgentHit(page), how: h.how, ...(h.via ? { via: h.via } : {}) }] : [];
      });
    },
    getPage: (id) => {
      const page = resolvePage(id);
      return page ? { ...buildAgentHit(page), text: page.text } : undefined;
    },
    neighbors: (id) => {
      const page = resolvePage(id);
      if (!page) return undefined;
      return [
        ...page.relations.map((r) => ({
          id: r.to,
          title: titleOf(r.to),
          kind: r.kind,
          note: r.note,
          direction: "out" as const,
        })),
        ...page.backlinks.map((b) => ({
          id: b.from,
          title: titleOf(b.from),
          kind: b.kind,
          note: b.note,
          direction: "in" as const,
        })),
      ];
    },
  };
}
