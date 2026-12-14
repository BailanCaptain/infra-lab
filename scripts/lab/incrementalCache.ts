import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { deserialize, serialize } from "node:v8";
import type { CompiledNode } from "../../src/content/wiki/schema";

const CACHE_VERSION = 1;
const CACHE_REL_PATH = "tools/wiki-runtime/incremental-cache.bin";

interface CachedCompiledEntry {
  readonly contentHash: string;
  readonly compiled: CompiledNode;
}

interface PersistedIncrementalCache {
  readonly version: number;
  readonly implementation: string;
  readonly root: string;
  readonly compiledPages: Record<string, CachedCompiledEntry>;
}

export interface IncrementalCompileStats {
  readonly root: string;
  readonly hits: number;
  readonly misses: number;
  readonly totalPages: number;
  readonly pruned: number;
  readonly recompiledFiles: readonly string[];
  readonly durationMs: number;
  readonly cachePath: string;
}

const memoryCaches = new Map<string, PersistedIncrementalCache>();
const lastStatsByRoot = new Map<string, IncrementalCompileStats>();

function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function pageCompileKey(
  implementation: string,
  body: string,
  legacyAnchors?: Readonly<Record<string, string>>,
): string {
  const anchorJson = legacyAnchors ? JSON.stringify(legacyAnchors) : "";
  return sha256Hex(`${CACHE_VERSION}\0${implementation}\0${body}\0${anchorJson}`);
}

function cachePathOf(root: string): string {
  return resolve(root, CACHE_REL_PATH);
}

function loadIncrementalCache(root: string, implementation: string): PersistedIncrementalCache {
  const resolvedRoot = resolve(root);
  const inMem = memoryCaches.get(resolvedRoot);
  if (inMem && inMem.implementation === implementation && inMem.version === CACHE_VERSION) {
    return inMem;
  }
  const path = cachePathOf(resolvedRoot);
  if (existsSync(path)) {
    try {
      const bytes = readFileSync(path);
      if (bytes.length >= 32) {
        const expectedHex = bytes.subarray(0, 32).toString("hex");
        const payload = bytes.subarray(32);
        if (sha256Hex(payload) === expectedHex) {
          const parsed = deserialize(payload) as PersistedIncrementalCache;
          if (
            parsed &&
            parsed.version === CACHE_VERSION &&
            parsed.implementation === implementation &&
            parsed.root === resolvedRoot &&
            parsed.compiledPages &&
            typeof parsed.compiledPages === "object"
          ) {
            memoryCaches.set(resolvedRoot, parsed);
            return parsed;
          }
        }
      }
    } catch {
      // Corrupt or unreadable disposable cache: rebuild cleanly from scratch.
    }
  }
  const fresh: PersistedIncrementalCache = {
    version: CACHE_VERSION,
    implementation,
    root: resolvedRoot,
    compiledPages: {},
  };
  memoryCaches.set(resolvedRoot, fresh);
  return fresh;
}

function persistIncrementalCache(cache: PersistedIncrementalCache): void {
  const path = cachePathOf(cache.root);
  let temp: string | undefined;
  try {
    mkdirSync(dirname(path), { recursive: true });
    const payload = serialize(cache);
    const header = Buffer.from(sha256Hex(payload), "hex");
    temp = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temp, Buffer.concat([header, payload]));
    renameSync(temp, path);
  } catch {
    // Read-only or contended cache directory must never break read-only consumers.
  } finally {
    if (temp) {
      try {
        rmSync(temp, { force: true });
      } catch {
        // Best-effort temp cleanup.
      }
    }
  }
}

export interface PageCompileInput {
  readonly file: string;
  readonly body: string;
  readonly legacyAnchors?: Readonly<Record<string, string>> | undefined;
}

/**
 * Per-entry content-addressed incremental markdown compiler cache.
 * Unchanged pages hit in O(1) by SHA-256(implementation + body + legacyAnchors);
 * only modified or newly added pages invoke `compileFn`.
 */
export function compilePagesIncrementally(
  root: string,
  implementation: string,
  items: readonly PageCompileInput[],
  compileFn: (body: string, legacyAnchors?: Readonly<Record<string, string>>) => CompiledNode,
): {
  readonly compiledPages: Record<string, CompiledNode>;
  readonly stats: IncrementalCompileStats;
} {
  const startedAt = performance.now();
  const resolvedRoot = resolve(root);
  const existing = loadIncrementalCache(resolvedRoot, implementation);
  const nextEntries: Record<string, CachedCompiledEntry> = {};
  const compiledPages: Record<string, CompiledNode> = {};
  const recompiledFiles: string[] = [];
  let hits = 0;
  let misses = 0;
  let dirty = false;

  for (const item of items) {
    const contentHash = pageCompileKey(implementation, item.body, item.legacyAnchors);
    const prev = existing.compiledPages[item.file];
    if (prev && prev.contentHash === contentHash) {
      nextEntries[item.file] = prev;
      compiledPages[item.file] = prev.compiled;
      hits += 1;
    } else {
      const compiled = compileFn(item.body, item.legacyAnchors);
      nextEntries[item.file] = { contentHash, compiled };
      compiledPages[item.file] = compiled;
      recompiledFiles.push(item.file);
      misses += 1;
      dirty = true;
    }
  }

  const prevCount = Object.keys(existing.compiledPages).length;
  const pruned = Math.max(0, prevCount - hits);
  if (pruned > 0) dirty = true;

  const updated: PersistedIncrementalCache = {
    version: CACHE_VERSION,
    implementation,
    root: resolvedRoot,
    compiledPages: nextEntries,
  };
  memoryCaches.set(resolvedRoot, updated);
  if (dirty || !existsSync(cachePathOf(resolvedRoot))) {
    persistIncrementalCache(updated);
  }

  const stats: IncrementalCompileStats = {
    root: resolvedRoot,
    hits,
    misses,
    totalPages: items.length,
    pruned,
    recompiledFiles,
    durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
    cachePath: cachePathOf(resolvedRoot),
  };
  lastStatsByRoot.set(resolvedRoot, stats);
  return { compiledPages, stats };
}

export function getLastIncrementalCacheStats(root: string): IncrementalCompileStats | undefined {
  return lastStatsByRoot.get(resolve(root));
}

export function clearIncrementalMemoryCache(root?: string): void {
  if (root) {
    const resolved = resolve(root);
    memoryCaches.delete(resolved);
    lastStatsByRoot.delete(resolved);
  } else {
    memoryCaches.clear();
    lastStatsByRoot.clear();
  }
}
