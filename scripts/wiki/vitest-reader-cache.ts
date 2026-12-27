import { createHash, randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import {
  lstat as lstatAsync,
  mkdir as mkdirAsync,
  readdir as readdirAsync,
  readFile as readFileAsync,
  readlink as readlinkAsync,
  rename as renameAsync,
  rm as rmAsync,
  writeFile as writeFileAsync,
} from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { deserialize, serialize } from "node:v8";
import type { LockedEvidenceSnapshot } from "../../server/snapshot";
import { pLimit } from "../../server/workspace-cache";
import { SLICE_DIR } from "../../src/content/wiki/slices";
import { DIAGRAM_DIR } from "./diagrams";
import { PAGE_DIRS } from "./pages";

export const VITEST_READER_CACHE_VERSION = 2;
export const VITEST_READER_CACHE_REL = "node_modules/.cache/infra-lab-vitest/reader-virtual-cache.v8";

export interface PrewarmedReaderPayload {
  readonly version: number;
  readonly cacheKey: string;
  readonly root: string;
  readonly revision: string;
  readonly snapshotModuleCode: string;
  readonly routesModuleCode: string;
  readonly homeDirectoryMetaCode: string;
  readonly constellationLayoutCode: string;
  readonly pages: Map<string, string>;
  readonly diagrams: Map<string, string>;
  readonly searchIndex: string;
  readonly searchIndexJson: string;
  readonly tier0Module: string;
  readonly tier0Json: string;
  readonly shardModules: Map<string, string>;
  readonly shardJsons: Map<string, string>;
  readonly graph: string;
  readonly graphJson: string;
  readonly lockedEvidence: LockedEvidenceSnapshot;
}

function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

type ListedCacheInput = { readonly kind: "file" | "symlink"; readonly relPath: string };

async function listMatchingFilesAsync(
  root: string,
  relDir: string,
  opts: { readonly recursive?: boolean; readonly predicate?: (name: string) => boolean } = {},
): Promise<ListedCacheInput[]> {
  const absDir = join(root, relDir);
  const out: ListedCacheInput[] = [];
  const visit = async (curAbs: string): Promise<void> => {
    let entries: Dirent[];
    try {
      entries = await readdirAsync(curAbs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const full = join(curAbs, entry.name);
      if (entry.isSymbolicLink()) {
        out.push({ kind: "symlink", relPath: relative(root, full).replace(/\\/g, "/") });
      } else if (entry.isDirectory()) {
        if (opts.recursive) await visit(full);
      } else if (entry.isFile()) {
        if (!opts.predicate || opts.predicate(entry.name)) {
          out.push({ kind: "file", relPath: relative(root, full).replace(/\\/g, "/") });
        }
      }
    }
  };
  await visit(absDir);
  return out;
}

const isNonTestTs = (name: string) => name.endsWith(".ts") && !name.endsWith(".test.ts");

/**
 * Deterministic content-byte SHA-256 over every wiki input, live review/drop state,
 * package manifest, and producer/compiler/schema TypeScript module.
 * Never relies solely on mtimes, so same-ms writes and `utimesSync` always invalidate cleanly.
 */
export async function computeReaderVirtualCacheKey(root: string): Promise<string> {
  const resolvedRoot = resolve(root);
  const directCandidates = [
    "wiki/HANDBOOK.md",
    "wiki/versions.json",
    "package.json",
    "pnpm-lock.yaml",
    "scripts/lab/incrementalCache.ts",
    "server/snapshot.ts",
    "server/workspace-cache.ts",
    "src/content/chapters.ts",
    "src/app/wiki/causalConstellationLayout.ts",
    "src/app/wiki/inferHardwareFamily.ts",
    "src/app/wiki/serveFenceSyntax.ts",
    "src/app/model/hardwareDeployOverlay.ts",
    "src/app/model/presetModelMatcher.ts",
  ];
  const groups = await Promise.all([
    ...PAGE_DIRS.map((dir) =>
      listMatchingFilesAsync(resolvedRoot, `wiki/${dir}`, { predicate: (n) => n.endsWith(".md") }),
    ),
    listMatchingFilesAsync(resolvedRoot, `wiki/${SLICE_DIR}`, { predicate: (n) => n.endsWith(".yaml") }),
    listMatchingFilesAsync(resolvedRoot, `wiki/${DIAGRAM_DIR}`, {
      predicate: (n) => n.endsWith(".yaml") || n.endsWith(".svg"),
    }),
    listMatchingFilesAsync(resolvedRoot, "wiki/raw", { recursive: true }),
    listMatchingFilesAsync(resolvedRoot, "wiki/seeds", {
      predicate: (n) => n.endsWith(".yaml") || n.endsWith(".yml"),
    }),
    listMatchingFilesAsync(resolvedRoot, "wiki/_jobs/reviews", { predicate: (n) => n.endsWith(".json") }),
    listMatchingFilesAsync(resolvedRoot, "wiki/_jobs/drops", { recursive: true }),
    listMatchingFilesAsync(resolvedRoot, "scripts/wiki", { recursive: true, predicate: isNonTestTs }),
    listMatchingFilesAsync(resolvedRoot, "src/content/wiki", { recursive: true, predicate: isNonTestTs }),
    listMatchingFilesAsync(resolvedRoot, "src/sim/doctor", { recursive: true, predicate: isNonTestTs }),
    listMatchingFilesAsync(resolvedRoot, "src/sim/catalog", { recursive: true, predicate: isNonTestTs }),
    listMatchingFilesAsync(resolvedRoot, "src/sim/rules", { recursive: true, predicate: isNonTestTs }),
    listMatchingFilesAsync(resolvedRoot, "src/sim/modelspec", {
      recursive: true,
      predicate: (n) => isNonTestTs(n) || n.endsWith(".json"),
    }),
  ]);

  const entriesByRel = new Map<string, ListedCacheInput>();
  for (const rel of directCandidates) {
    try {
      const st = await lstatAsync(join(resolvedRoot, rel));
      if (st.isSymbolicLink()) entriesByRel.set(rel, { kind: "symlink", relPath: rel });
      else if (st.isFile()) entriesByRel.set(rel, { kind: "file", relPath: rel });
    } catch {
      // Optional file absent (e.g. versions.json in minimal temp fixtures).
    }
  }
  for (const group of groups) {
    for (const item of group) entriesByRel.set(item.relPath, item);
  }
  const sortedEntries = [...entriesByRel.values()].sort((a, b) =>
    a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0,
  );

  const limit = pLimit(32);
  const perFileHashes = await Promise.all(
    sortedEntries.map((item) =>
      limit(async () => {
        if (item.kind === "symlink") {
          let target = "";
          try {
            target = await readlinkAsync(join(resolvedRoot, item.relPath));
          } catch {
            target = "<unreadable>";
          }
          return `symlink:${item.relPath}\0${target}`;
        }
        const buf = await readFileAsync(join(resolvedRoot, item.relPath));
        return `${item.relPath}\0${buf.length}\0${sha256Hex(buf)}`;
      }),
    ),
  );

  const hash = createHash("sha256");
  hash.update(`vitest-reader-cache-v${VITEST_READER_CACHE_VERSION}\0serve\0`);
  for (const line of perFileHashes) {
    hash.update(line);
    hash.update("\n");
  }
  return hash.digest("hex");
}

export async function readPrewarmedReaderCache(
  root: string,
  expectedKey: string,
): Promise<PrewarmedReaderPayload | undefined> {
  const resolvedRoot = resolve(root);
  const cachePath = join(resolvedRoot, VITEST_READER_CACHE_REL);
  try {
    const bytes = await readFileAsync(cachePath);
    if (bytes.length < 32) return undefined;
    const expectedHex = bytes.subarray(0, 32).toString("hex");
    const payloadBuf = bytes.subarray(32);
    if (sha256Hex(payloadBuf) !== expectedHex) return undefined;
    const parsed = deserialize(payloadBuf) as Partial<PrewarmedReaderPayload>;
    if (
      parsed.version !== VITEST_READER_CACHE_VERSION ||
      parsed.cacheKey !== expectedKey ||
      parsed.root !== resolvedRoot ||
      typeof parsed.revision !== "string" ||
      typeof parsed.snapshotModuleCode !== "string" ||
      typeof parsed.routesModuleCode !== "string" ||
      typeof parsed.homeDirectoryMetaCode !== "string" ||
      typeof parsed.constellationLayoutCode !== "string" ||
      !(parsed.pages instanceof Map) ||
      !(parsed.diagrams instanceof Map) ||
      !(parsed.shardModules instanceof Map) ||
      !(parsed.shardJsons instanceof Map) ||
      !parsed.lockedEvidence
    ) {
      return undefined;
    }
    return parsed as PrewarmedReaderPayload;
  } catch {
    return undefined;
  }
}

export async function writePrewarmedReaderCache(
  root: string,
  payload: PrewarmedReaderPayload,
): Promise<void> {
  const resolvedRoot = resolve(root);
  const cachePath = join(resolvedRoot, VITEST_READER_CACHE_REL);
  let temp: string | undefined;
  try {
    await mkdirAsync(dirname(cachePath), { recursive: true });
    const serialized = serialize(payload);
    const header = Buffer.from(sha256Hex(serialized), "hex");
    temp = `${cachePath}.${randomUUID()}.tmp`;
    await writeFileAsync(temp, Buffer.concat([header, serialized]));
    for (let attempt = 0; ; attempt++) {
      try {
        await renameAsync(temp, cachePath);
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt >= 4 || !["EPERM", "EACCES", "EBUSY"].includes(code ?? "")) throw error;
        await new Promise((r) => setTimeout(r, 20 * (attempt + 1)));
      }
    }
  } catch {
    // Disposable test cache failure must never break test execution.
  } finally {
    if (temp) await rmAsync(temp, { force: true }).catch(() => {});
  }
}

export {
  computeRawHastCompilerDigest,
  getOrCompileRawHastPages,
  VITEST_RAW_HAST_CACHE_REL,
  VITEST_RAW_HAST_CACHE_VERSION,
} from "./raw-hast-cache";
