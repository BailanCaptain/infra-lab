import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { deserialize, serialize } from "node:v8";
import type { CompiledNode } from "../../src/content/wiki/refs";
import { compileMarkdown } from "./compile-markdown";

export const VITEST_RAW_HAST_CACHE_VERSION = 1;
export const VITEST_RAW_HAST_CACHE_REL = "node_modules/.cache/infra-lab-vitest/raw-hast-cache.v8";

interface RawHastCacheEntry {
  readonly contentHash: string;
  readonly compiled: CompiledNode;
}

interface PersistedRawHastCache {
  readonly version: number;
  readonly compilerDigest: string;
  readonly root: string;
  readonly entries: Record<string, RawHastCacheEntry>;
}

const RAW_HAST_PRODUCER_FILES = [
  "scripts/wiki/compile-markdown.ts",
  "src/content/wiki/anchors.ts",
  "src/content/wiki/evidenceMarks.ts",
  "src/content/wiki/markdown.ts",
  "src/content/wiki/refs.ts",
  "src/content/wiki/schema.ts",
  "src/content/wiki/hast-pack.ts",
  "package.json",
  "pnpm-lock.yaml",
] as const;

function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function computeRawHastCompilerDigest(root: string): string {
  const resolvedRoot = resolve(root);
  const hash = createHash("sha256");
  hash.update(`raw-hast-v${VITEST_RAW_HAST_CACHE_VERSION}\0`);
  for (const rel of RAW_HAST_PRODUCER_FILES) {
    const abs = join(resolvedRoot, rel);
    if (!existsSync(abs)) continue;
    const buf = readFileSync(abs);
    hash.update(`${rel}\0${buf.length}\0${sha256Hex(buf)}\n`);
  }
  return hash.digest("hex");
}

function readRawHastCacheSync(root: string, compilerDigest: string): PersistedRawHastCache {
  const resolvedRoot = resolve(root);
  const cachePath = join(resolvedRoot, VITEST_RAW_HAST_CACHE_REL);
  if (existsSync(cachePath)) {
    try {
      const bytes = readFileSync(cachePath);
      if (bytes.length >= 32) {
        const expectedHex = bytes.subarray(0, 32).toString("hex");
        const payload = bytes.subarray(32);
        if (sha256Hex(payload) === expectedHex) {
          const parsed = deserialize(payload) as Partial<PersistedRawHastCache>;
          if (
            parsed.version === VITEST_RAW_HAST_CACHE_VERSION &&
            parsed.compilerDigest === compilerDigest &&
            parsed.root === resolvedRoot &&
            parsed.entries &&
            typeof parsed.entries === "object"
          ) {
            return parsed as PersistedRawHastCache;
          }
        }
      }
    } catch {
      // Corrupt or unreadable cache: rebuild cleanly from scratch.
    }
  }
  return {
    version: VITEST_RAW_HAST_CACHE_VERSION,
    compilerDigest,
    root: resolvedRoot,
    entries: {},
  };
}

function writeRawHastCacheSync(cache: PersistedRawHastCache): void {
  const cachePath = join(cache.root, VITEST_RAW_HAST_CACHE_REL);
  let temp: string | undefined;
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    const serialized = serialize(cache);
    const header = Buffer.from(sha256Hex(serialized), "hex");
    temp = `${cachePath}.${randomUUID()}.tmp`;
    writeFileSync(temp, Buffer.concat([header, serialized]));
    renameSync(temp, cachePath);
  } catch {
    // Disposable test cache failure must never break test execution.
  } finally {
    if (temp) {
      try {
        rmSync(temp, { force: true });
      } catch {
        // Ignore cleanup errors.
      }
    }
  }
}

/**
 * Per-page content-addressed cache for RAW (un-sliced) markdown compilation used by `hast-pack.test.ts`.
 * Keyed strictly by `compilerDigest + rawBody + legacyAnchors`, completely separate from composed
 * snapshot ASTs and never writing to `tools/wiki-runtime/`.
 */
export function getOrCompileRawHastPages(
  root: string,
  items: readonly {
    readonly file: string;
    readonly rawBody: string;
    readonly legacyAnchors?: Readonly<Record<string, string>> | undefined;
  }[],
): { readonly compiledByFile: Map<string, CompiledNode>; readonly hits: number; readonly misses: number } {
  const resolvedRoot = resolve(root);
  const compilerDigest = computeRawHastCompilerDigest(resolvedRoot);
  const existing = readRawHastCacheSync(resolvedRoot, compilerDigest);
  const nextEntries: Record<string, RawHastCacheEntry> = {};
  const compiledByFile = new Map<string, CompiledNode>();
  let hits = 0;
  let misses = 0;
  let dirty = false;

  for (const item of items) {
    const anchorJson = item.legacyAnchors ? JSON.stringify(item.legacyAnchors) : "";
    const contentHash = sha256Hex(`${compilerDigest}\0${item.rawBody}\0${anchorJson}`);
    const prev = existing.entries[item.file];
    if (prev && prev.contentHash === contentHash) {
      nextEntries[item.file] = prev;
      compiledByFile.set(item.file, prev.compiled);
      hits += 1;
    } else {
      const compiled = compileMarkdown(item.rawBody, item.legacyAnchors);
      nextEntries[item.file] = { contentHash, compiled };
      compiledByFile.set(item.file, compiled);
      misses += 1;
      dirty = true;
    }
  }

  if (Object.keys(existing.entries).length !== Object.keys(nextEntries).length) {
    dirty = true;
  }
  if (dirty) {
    writeRawHastCacheSync({
      version: VITEST_RAW_HAST_CACHE_VERSION,
      compilerDigest,
      root: resolvedRoot,
      entries: nextEntries,
    });
  }
  return { compiledByFile, hits, misses };
}
