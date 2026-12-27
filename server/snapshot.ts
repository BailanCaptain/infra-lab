import { randomUUID } from "node:crypto";
import { type FSWatcher, readdirSync, readFileSync, watch } from "node:fs";
import {
  access as accessAsync,
  lstat as lstatAsync,
  mkdir as mkdirAsync,
  readdir as readdirAsync,
  readFile as readFileAsync,
  rename as renameAsync,
  rm as rmAsync,
  writeFile as writeFileAsync,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deserialize, serialize } from "node:v8";
import {
  compilePagesIncrementallyAsync,
  readIncrementalCompiledEntriesAsync,
} from "../scripts/lab/incrementalCache";
import { buildRegistry, renderIndex } from "../scripts/wiki/build";
import { compileMarkdown } from "../scripts/wiki/compile-markdown";
import { DIAGRAM_DIR, type DiagramProblem } from "../scripts/wiki/diagrams";
import {
  composeRawMarkdownFromParsed,
  composeWikiPage,
  PAGE_DIRS,
  type PageProblem,
  type WikiPage,
} from "../scripts/wiki/pages";
import { fileStamp, localFile } from "../scripts/wiki/review-files";
import { atomicTextAsync, digest, WorkflowStore } from "../scripts/wiki/workflow";
import { deriveParamDisplayTitle } from "../src/content/wiki/param-display";
import { buildIndex, serializeSearchIndex } from "../src/content/wiki/retrieve";
import {
  type CompiledNode,
  collectLegacyIdConflicts,
  formatLegacyIdConflict,
  readerSnapshotSchema,
  type SkippedPage,
} from "../src/content/wiki/schema";
import { SLICE_DIR } from "../src/content/wiki/slices";
import {
  type CachedDiagramRecord,
  type CachedHandbookRecord,
  type CachedPageRecord,
  type CachedRawRecord,
  type CachedSliceRecord,
  checkNoPublishingReviewAsync,
  computeStreamingFilesRevision,
  extractPageAssetRefs,
  type FileStamp,
  fileStampAsync,
  formatFileStamp,
  getWorkspaceState,
  localFileAsync,
  pLimit,
  syncRawFilesAsync,
  syncWorkspaceInputsAsync,
  verifySafeDirAsync,
  WATCH_FALLBACK_TTL_MS,
} from "./workspace-cache";

type InvalidPagePolicy = "reject" | "skip";

const reasonOf = (problems: readonly PageProblem[]) =>
  problems.map((p) => `[${p.rule}] ${p.message}`).join("；");

export interface Snapshot {
  readonly revision: string;
  readonly files: { file: string; text: string }[];
  readonly pageTexts: { file: string; text: string }[];
  readonly effectivePageTexts: { file: string; text: string }[];
  readonly compiledPages: Record<string, CompiledNode>;
  readonly diagrams: { id: string; svg: string }[];
  readonly registry: ReturnType<typeof buildRegistry>;
  readonly handbook: ReturnType<typeof import("../scripts/wiki/handbook").sliceHandbook>;
  readonly index: ReturnType<typeof buildIndex>;
  readonly skipped: SkippedPage[];
}

interface CachedBuildEntry {
  readonly stamp: string;
  readonly snapshot: Snapshot;
  readonly compileKeys: Record<string, string>;
  readonly contentVersion: number;
  readonly chatSafe: boolean;
  readonly firstRejectError?: string | undefined;
  readonly hydratedFromDiskOnly: boolean;
}

const snapshotsByRoot = new Map<string, CachedBuildEntry>();
const inflightBuildsByRoot = new Map<string, Promise<CachedBuildEntry>>();
const recentSnapshotsByRoot = new Map<string, Map<string, Snapshot>>();
const trustedSnapshots = new WeakSet<Snapshot>();
const MAX_RECENT_REVISIONS = 2;

function recordRecentSnapshot(resolvedRoot: string, snapshot: Snapshot): void {
  trustedSnapshots.add(snapshot);
  let bucket = recentSnapshotsByRoot.get(resolvedRoot);
  if (!bucket) {
    bucket = new Map();
    recentSnapshotsByRoot.set(resolvedRoot, bucket);
  }
  if (bucket.has(snapshot.revision)) {
    bucket.delete(snapshot.revision);
  }
  bucket.set(snapshot.revision, snapshot);
  while (bucket.size > MAX_RECENT_REVISIONS) {
    const oldest = bucket.keys().next().value;
    if (oldest === undefined) break;
    bucket.delete(oldest);
  }
}

export function getRecentSnapshotByRevision(root: string, revision: string): Snapshot | undefined {
  return recentSnapshotsByRoot.get(resolve(root))?.get(revision);
}

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

export interface SnapshotReadOptions {
  readonly revalidate?: boolean | undefined;
  readonly persistCache?: boolean | undefined;
  readonly bypassDiskCache?: boolean | undefined;
}

// Derived caches are disposable. Pin their producer too, so a parser/schema update cannot reuse old validation.
const implementation = digest(
  [
    "wiki/versions.json",
    "server/snapshot.ts",
    "server/workspace-cache.ts",
    "scripts/lab/incrementalCache.ts",
    "scripts/wiki/compile-markdown.ts",
    "scripts/wiki/reader-plugin.ts",
    "scripts/wiki/evidence.ts",
    "scripts/wiki/versions.ts",
    "scripts/wiki/raw-viewer.ts",
    "scripts/wiki/build.ts",
    "scripts/wiki/diagrams.ts",
    "scripts/wiki/native-svg.ts",
    "scripts/wiki/pages.ts",
    "scripts/wiki/raw.ts",
    "scripts/wiki/handbook.ts",
    "scripts/wiki/review-files.ts",
    "scripts/wiki/review-index.ts",
    "src/content/chapters.ts",
    "src/content/wiki/diagram-sanitize.ts",
    "src/content/wiki/hast-pack.ts",
    "src/content/wiki/tiered-index.ts",
    "src/content/wiki/refs.ts",
    "src/content/wiki/schema.ts",
    "src/content/wiki/slices.ts",
    "src/content/wiki/param-display.ts",
    "src/content/wiki/page-names.ts",
    "src/content/wiki/markdown.ts",
    "src/content/wiki/anchors.ts",
    "src/content/wiki/evidenceMarks.ts",
    "src/content/wiki/citation-check.ts",
    "src/content/wiki/retrieve.ts",
    "src/content/wiki/search-core.ts",
    "src/content/wiki/relations.ts",
    "pnpm-lock.yaml",
  ]
    .map((path) => `${path}:${fileStamp(fileURLToPath(new URL(`../${path}`, import.meta.url)))}`)
    .join("\n"),
);

const rawFilesOf = (snapshot: Snapshot) =>
  snapshot.files.filter((f) => f.file.startsWith("raw/")).map((f) => `wiki/${f.file}`);

const PERSISTED_SNAPSHOT_VERSION = 3;

type PersistedSnapshotV3 = {
  readonly version: typeof PERSISTED_SNAPSHOT_VERSION;
  readonly implementation: string;
  readonly root: string;
  readonly stamp: string;
  readonly chatSafe: boolean;
  readonly firstRejectError?: string | undefined;
  readonly revision: string;
  readonly files: Snapshot["files"];
  readonly pageTextFiles: string[];
  /** Per-page compile keys (`pageCompileKey`) used to validate AST entries from `incremental-cache.bin`. */
  readonly compileKeys: Record<string, string>;
  /** Only stores overrides where effectiveText !== raw page text (dedupes non-sliced pages). */
  readonly effectiveTextOverrides: Record<string, string>;
  readonly diagramIds: string[];
  readonly registry: Snapshot["registry"];
  readonly handbook: Snapshot["handbook"];
  readonly index: Snapshot["index"];
  readonly skipped: Snapshot["skipped"];
};

async function inputStampAsync(root: string, rawFilePaths: readonly string[]): Promise<string> {
  const limit = pLimit(32);
  const directPaths = ["wiki/HANDBOOK.md", ...rawFilePaths];
  const directStamps = await Promise.all(
    directPaths.map((relPath) =>
      limit(async () => {
        const abs = await localFileAsync(root, relPath);
        return [relPath, await fileStampAsync(abs)] as [string, string];
      }),
    ),
  );
  const dirStampGroups = await Promise.all(
    [...PAGE_DIRS, DIAGRAM_DIR, SLICE_DIR].map(async (dir) => {
      const full = await verifySafeDirAsync(root, `wiki/${dir}`);
      if (!full) return [] as [string, string][];
      const names = (await readdirAsync(full))
        .filter((name) =>
          dir === DIAGRAM_DIR
            ? /\.(yaml|svg)$/.test(name)
            : dir === SLICE_DIR
              ? name.endsWith(".yaml")
              : name.endsWith(".md"),
        )
        .sort();
      return Promise.all(
        names.map((name) =>
          limit(
            async () => [`wiki/${dir}/${name}`, await fileStampAsync(join(full, name))] as [string, string],
          ),
        ),
      );
    }),
  );
  const stamps: [string, string][] = [...directStamps];
  for (const group of dirStampGroups) stamps.push(...group);
  return JSON.stringify(stamps);
}

function buildAssembledInputStamp(
  handbook: CachedHandbookRecord,
  rawFilePaths: readonly string[],
  rawByFile: ReadonlyMap<string, CachedRawRecord>,
  pageRecords: readonly CachedPageRecord[],
  diagramRecords: readonly CachedDiagramRecord[],
  sliceRecords: readonly CachedSliceRecord[],
): string {
  const stamps: [string, string][] = [["wiki/HANDBOOK.md", handbook.stamp]];
  for (const relPath of rawFilePaths) {
    const rec = rawByFile.get(relPath.slice(5));
    if (!rec) return "";
    stamps.push([relPath, rec.stamp]);
  }
  for (const dir of PAGE_DIRS) {
    const inDir = pageRecords
      .filter((r) => r.dir === dir)
      .map((r) => ({ name: r.file.slice(dir.length + 1), file: r.file, stamp: r.stamp }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const item of inDir) {
      stamps.push([`wiki/${item.file}`, item.stamp]);
    }
  }
  const diagramItems: Array<{ name: string; stamp: string }> = [];
  for (const diag of diagramRecords) {
    if (diag.specStamp !== undefined) {
      diagramItems.push({ name: `${diag.id}.yaml`, stamp: diag.specStamp });
    }
    if (diag.svgStamp !== undefined) {
      diagramItems.push({ name: `${diag.id}.svg`, stamp: diag.svgStamp });
    }
  }
  diagramItems.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const item of diagramItems) {
    stamps.push([`wiki/${DIAGRAM_DIR}/${item.name}`, item.stamp]);
  }
  const sliceItems = sliceRecords
    .map((s) => ({ name: s.file.slice(SLICE_DIR.length + 1), file: s.file, stamp: s.stamp }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const item of sliceItems) {
    stamps.push([`wiki/${item.file}`, item.stamp]);
  }
  return JSON.stringify(stamps);
}

async function readSharedSnapshotAsync(
  root: string,
  policy: InvalidPagePolicy,
): Promise<CachedBuildEntry | undefined> {
  try {
    const path = await localFileAsync(root, "tools/wiki-runtime/reader-snapshot.bin");
    const bytes = await readFileAsync(path);
    const payload = bytes.subarray(32);
    if (bytes.length < 32 || digest(payload) !== bytes.subarray(0, 32).toString("hex")) return undefined;
    const cached = deserialize(payload) as Partial<PersistedSnapshotV3>;
    if (
      cached.version !== PERSISTED_SNAPSHOT_VERSION ||
      cached.implementation !== implementation ||
      cached.root !== resolve(root) ||
      !cached.files ||
      !cached.pageTextFiles ||
      !cached.compileKeys ||
      typeof cached.compileKeys !== "object" ||
      !cached.diagramIds ||
      !cached.registry ||
      !cached.handbook ||
      !cached.index ||
      !cached.revision ||
      !cached.stamp ||
      (policy === "reject" && !cached.chatSafe)
    ) {
      return undefined;
    }
    const rawList = cached.files.filter((f) => f.file.startsWith("raw/")).map((f) => `wiki/${f.file}`);
    if ((await inputStampAsync(root, rawList)) !== cached.stamp) return undefined;
    const compiledEntries =
      cached.pageTextFiles.length > 0
        ? await readIncrementalCompiledEntriesAsync(root, implementation)
        : undefined;
    const compiledPages: Record<string, CompiledNode> = {};
    for (const file of cached.pageTextFiles) {
      const expectedKey = cached.compileKeys[file];
      const entry = compiledEntries?.[file];
      if (!expectedKey || !entry || entry.contentHash !== expectedKey) {
        return undefined;
      }
      compiledPages[file] = entry.compiled;
    }
    const fileMap = new Map(cached.files.map((f) => [f.file, f.text]));
    const pageTexts = cached.pageTextFiles.map((file) => ({ file, text: fileMap.get(file) ?? "" }));
    const overrides = cached.effectiveTextOverrides ?? {};
    const effectivePageTexts = pageTexts.map((p) => ({
      file: p.file,
      text: overrides[p.file] ?? p.text,
    }));
    const diagrams = cached.diagramIds.map((id) => ({
      id,
      svg: fileMap.get(`${DIAGRAM_DIR}/${id}.svg`) ?? "",
    }));
    const snapshot: Snapshot = {
      revision: cached.revision,
      files: cached.files,
      pageTexts,
      effectivePageTexts,
      compiledPages,
      diagrams,
      registry: cached.registry,
      handbook: cached.handbook,
      index: cached.index,
      skipped: cached.skipped ?? [],
    };
    trustedSnapshots.add(snapshot);
    return {
      stamp: cached.stamp,
      snapshot,
      compileKeys: cached.compileKeys,
      contentVersion: 0,
      chatSafe: Boolean(cached.chatSafe),
      firstRejectError: cached.firstRejectError,
      hydratedFromDiskOnly: true,
    };
  } catch {
    return undefined;
  }
}

async function persistSnapshotAsync(root: string, entry: CachedBuildEntry): Promise<void> {
  let temp: string | undefined;
  try {
    const path = await localFileAsync(root, "tools/wiki-runtime/reader-snapshot.bin");
    await mkdirAsync(dirname(path), { recursive: true });
    const rawByFile = new Map(entry.snapshot.pageTexts.map((p) => [p.file, p.text]));
    const effectiveTextOverrides: Record<string, string> = {};
    for (const eff of entry.snapshot.effectivePageTexts) {
      if (eff.text !== rawByFile.get(eff.file)) {
        effectiveTextOverrides[eff.file] = eff.text;
      }
    }
    const record: PersistedSnapshotV3 = {
      version: PERSISTED_SNAPSHOT_VERSION,
      implementation,
      root: resolve(root),
      stamp: entry.stamp,
      chatSafe: entry.chatSafe,
      ...(entry.firstRejectError !== undefined ? { firstRejectError: entry.firstRejectError } : {}),
      revision: entry.snapshot.revision,
      files: entry.snapshot.files,
      pageTextFiles: entry.snapshot.pageTexts.map((p) => p.file),
      compileKeys: entry.compileKeys,
      effectiveTextOverrides,
      diagramIds: entry.snapshot.diagrams.map((d) => d.id),
      registry: entry.snapshot.registry,
      handbook: entry.snapshot.handbook,
      index: entry.snapshot.index,
      skipped: entry.snapshot.skipped,
    };
    const payload = serialize(record);
    temp = `${path}.${randomUUID()}.tmp`;
    await writeFileAsync(temp, Buffer.concat([Buffer.from(digest(payload), "hex"), payload]));
    for (let attempt = 0; ; attempt++) {
      try {
        await renameAsync(temp, path);
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt >= 4 || !["EPERM", "EACCES", "EBUSY"].includes(code ?? "")) throw error;
        await new Promise((r) => setTimeout(r, 20 * (attempt + 1)));
      }
    }
  } catch {
    // A read-only cache directory must not make valid knowledge unavailable.
  } finally {
    if (temp) {
      await rmAsync(temp, { force: true }).catch(() => {});
    }
  }
}

async function assembleSnapshotFromWorkspaceAsync(
  root: string,
  state: ReturnType<typeof getWorkspaceState>,
  dirtyBatch: ReadonlySet<string> | undefined,
  compileOpts: { readonly persist: boolean; readonly bypassDiskCache: boolean },
): Promise<CachedBuildEntry> {
  // Snapshot workspace inputs synchronously before any async compilation/I/O so concurrent
  // status scans cannot mix partial edits into the assembled snapshot or its stamp check.
  const pageRecords = [...state.pagesByFile.values()];
  const pageByFile = new Map(pageRecords.map((r) => [r.file, r]));
  const sliceRecords = [...state.slicesById.values()];
  const sliceById = new Map(sliceRecords.map((r) => [r.id, r]));
  const diagramRecords = [...state.diagramsById.values()];
  const diagramById = new Map(diagramRecords.map((r) => [r.id, r]));
  const handbook = state.handbook;

  const skipped: SkippedPage[] = [];
  let firstRejectError: string | undefined;
  const noteReject = (msg: string) => {
    if (firstRejectError === undefined) firstRejectError = msg;
  };
  const invalid = (rejectMessage: string, file: string, reason: string) => {
    noteReject(rejectMessage);
    skipped.push({ id: basename(file, ".md"), file, reason });
  };

  const sliceProblems: PageProblem[] = [];
  for (const sliceRec of sliceRecords) {
    if (sliceRec.problem) sliceProblems.push(sliceRec.problem);
  }
  if (sliceProblems.length > 0) {
    noteReject("知识库版本切片不合法，暂不接受新问答");
  }
  const badSlicePageIds = new Set(sliceProblems.map((p) => basename(p.file, ".yaml")));

  const sortedPageFiles = [...pageByFile.keys()].sort();
  const read: Array<{
    text: string;
    effectiveText: string;
    page: WikiPage;
    sliceEntry?: CachedSliceRecord | undefined;
    rawRefs: readonly string[];
    diagramIds: readonly string[];
    jsonFileEntry: string;
  }> = [];

  for (const file of sortedPageFiles) {
    const rec = pageByFile.get(file)!;
    if (!rec.parsed.page || rec.parsed.problems.length > 0) {
      invalid("知识库页面不合法，暂不接受新问答", file, reasonOf(rec.parsed.problems));
      continue;
    }
    const basePage = rec.parsed.page;
    if (badSlicePageIds.has(basePage.fm.id)) {
      invalid(
        "知识库版本切片不合法，暂不接受新问答",
        file,
        reasonOf(sliceProblems.filter((p) => basename(p.file, ".yaml") === basePage.fm.id)),
      );
      continue;
    }
    const sliceEntry = sliceById.get(basePage.fm.id);
    const composedPage = sliceEntry?.slice ? composeWikiPage(basePage, sliceEntry.slice) : basePage;
    const effectiveText = sliceEntry?.slice
      ? composeRawMarkdownFromParsed(basePage, rec.rawText, sliceEntry.slice)
      : rec.rawText;
    const composedRefs = sliceEntry?.slice ? extractPageAssetRefs(composedPage) : undefined;
    read.push({
      text: rec.rawText,
      effectiveText,
      page: composedPage,
      sliceEntry,
      rawRefs: composedRefs ? composedRefs.rawRefs : rec.rawRefs,
      diagramIds: composedRefs ? composedRefs.diagramIds : rec.diagramIds,
      jsonFileEntry: rec.jsonFileEntry,
    });
  }

  const diagramProblems: DiagramProblem[] = [];
  for (const diag of diagramRecords) {
    if (diag.problems.length > 0) diagramProblems.push(...diag.problems);
  }
  if (diagramProblems.length > 0) {
    noteReject("知识库图 spec 不合法，暂不接受新问答");
  }
  const brokenDiagrams = new Set(diagramProblems.map((p) => basename(p.file).replace(/\.(yaml|svg)$/, "")));

  const diagramIssue = (id: string): string[] => {
    const diagram = diagramById.get(id);
    if (!diagram || !diagram.spec) {
      if (brokenDiagrams.has(id)) return [`正文引用的图 ${id} 的 spec 不合法`];
      return [`正文引用的图 ${id} 不存在`];
    }
    if (brokenDiagrams.has(id)) return [`正文引用的图 ${id} 的 spec 不合法`];
    if (diagram.svgText === undefined) return [`正文引用的图 ${id} 还没有 SVG`];
    return [];
  };

  const kept = read.filter((item) => {
    const issues = item.diagramIds.flatMap(diagramIssue);
    if (!issues.length) return true;
    invalid(issues[0] ?? "", item.page.file, issues.join("；"));
    return false;
  });

  const pages = kept.map((r) => r.page);
  const legacyConflicts = collectLegacyIdConflicts(
    pages.map((p) => ({ id: p.fm.id, file: p.file, legacyIds: p.fm.legacyIds })),
    skipped,
  );
  if (legacyConflicts.length > 0) {
    throw new Error(`知识库 legacyIds 路由冲突：${formatLegacyIdConflict(legacyConflicts[0]!)}`);
  }

  const pageTexts = kept.map((r) => ({ file: r.page.file, text: r.text }));
  const effectivePageTexts = kept.map((r) => ({ file: r.page.file, text: r.effectiveText }));
  const sliceFiles = kept.flatMap((r) =>
    r.sliceEntry?.slice
      ? [{ file: r.sliceEntry.file, text: r.sliceEntry.rawText, jsonFileEntry: r.sliceEntry.jsonFileEntry }]
      : [],
  );

  const { compiledPages, compileKeys } = await compilePagesIncrementallyAsync(
    root,
    implementation,
    kept.map((r) => ({
      file: r.page.file,
      body: r.page.body.trim(),
      legacyAnchors: r.page.fm.legacyAnchors,
    })),
    compileMarkdown,
    compileOpts,
  );

  const bodyByFile = new Map(kept.map((r) => [r.page.file, r.page.body.trim()]));
  const baseRegistry = buildRegistry(pages);
  const registry = {
    ...baseRegistry,
    pages: baseRegistry.pages.map((page) => {
      const derived = deriveParamDisplayTitle(page, bodyByFile.get(page.file) ?? "");
      return derived !== page.title ? { ...page, displayTitle: derived } : page;
    }),
  };

  if (!handbook) throw new Error("缺少 wiki/HANDBOOK.md");
  const indexMd = renderIndex(pages);
  const indexMdEntry = JSON.stringify({ file: "index.md", text: indexMd });

  const rawPaths = [...new Set(kept.flatMap((r) => r.rawRefs))];
  await syncRawFilesAsync(state, rawPaths, dirtyBatch);
  const rawEntries = rawPaths.map((file) => {
    const rec = state.rawByFile.get(file);
    if (!rec) throw new Error(`raw 快照不存在：${file}`);
    return rec;
  });
  const rawByFileMap = new Map(rawEntries.map((r) => [r.file, r]));
  const contentVersion = state.workspaceContentVersion;

  const referencedDiagramIds = [...new Set(kept.flatMap((r) => r.diagramIds))].sort();
  const diagramFileEntries: Array<{ file: string; text: string; jsonFileEntry: string }> = [];
  const diagramsList: { id: string; svg: string }[] = [];
  for (const id of referencedDiagramIds) {
    const diagram = diagramById.get(id);
    if (!diagram || !diagram.spec || diagram.specText === undefined || diagram.svgText === undefined) {
      throw new Error(`正文引用的图 ${id} 不存在`);
    }
    diagramFileEntries.push(
      {
        file: diagram.specFile,
        text: diagram.specText,
        jsonFileEntry:
          diagram.jsonSpecEntry ?? JSON.stringify({ file: diagram.specFile, text: diagram.specText }),
      },
      {
        file: diagram.svgFile,
        text: diagram.svgText,
        jsonFileEntry:
          diagram.jsonSvgEntry ?? JSON.stringify({ file: diagram.svgFile, text: diagram.svgText }),
      },
    );
    diagramsList.push({ id, svg: diagram.svgText });
  }

  const allFileEntries: Array<{ file: string; text: string; jsonFileEntry: string }> = [
    ...kept.map((r) => ({ file: r.page.file, text: r.text, jsonFileEntry: r.jsonFileEntry })),
    ...sliceFiles,
    { file: "index.md", text: indexMd, jsonFileEntry: indexMdEntry },
    { file: "HANDBOOK.md", text: handbook.text, jsonFileEntry: handbook.jsonFileEntry },
    ...rawEntries.map((r) => ({ file: r.file, text: r.text, jsonFileEntry: r.jsonFileEntry })),
    ...diagramFileEntries,
  ].sort((a, b) => a.file.localeCompare(b.file));

  const files = allFileEntries.map(({ file, text }) => ({ file, text }));
  const revision = computeStreamingFilesRevision(allFileEntries);
  const snapshot: Snapshot = {
    revision,
    files,
    pageTexts,
    effectivePageTexts,
    compiledPages,
    diagrams: diagramsList,
    registry,
    handbook: handbook.slices,
    index: buildIndex(registry.pages.map((page) => ({ ...page, text: bodyByFile.get(page.file) ?? "" }))),
    skipped,
  };

  const chatSafe = !skipped.length && !diagramProblems.length && !sliceProblems.length;
  const rawFilePaths = rawFilesOf(snapshot);
  const assembledStamp = buildAssembledInputStamp(
    handbook,
    rawFilePaths,
    rawByFileMap,
    pageRecords,
    diagramRecords,
    sliceRecords,
  );
  const diskStamp = await inputStampAsync(root, rawFilePaths);
  if (!assembledStamp || assembledStamp !== diskStamp) {
    state.fullRescanNeeded = true;
    state.knowledgeDirtyGen += 1;
    throw new Error("知识库在读取时改变，请重试");
  }
  trustedSnapshots.add(snapshot);
  return {
    stamp: diskStamp,
    snapshot,
    compileKeys,
    contentVersion,
    chatSafe,
    firstRejectError,
    hydratedFromDiskOnly: false,
  };
}

function enforcePolicy(entry: CachedBuildEntry, policy: InvalidPagePolicy): Snapshot {
  if (policy === "reject" && !entry.chatSafe) {
    throw new Error(entry.firstRejectError ?? "知识库页面不合法，暂不接受新问答");
  }
  return entry.snapshot;
}

const isSameResolvedRoot = (a: string, b: string): boolean =>
  process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
const persistedEntries = new WeakSet<CachedBuildEntry>();

async function cachedSnapshotAsync(
  root: string,
  policy: InvalidPagePolicy,
  opts: SnapshotReadOptions = {},
): Promise<Snapshot> {
  const resolvedRoot = resolve(root);
  await checkNoPublishingReviewAsync(resolvedRoot);

  const state = getWorkspaceState(resolvedRoot);
  const cached = snapshotsByRoot.get(resolvedRoot);
  const now = performance.now();
  const forceRevalidate = Boolean(opts.revalidate);
  const bypassDiskCache = Boolean(opts.bypassDiskCache);
  // Suppress writes to the real checkout's tools/wiki-runtime/*.bin during Vitest runs so
  // concurrent read-only suites never race with param-display-snapshot's mtime/sha guard.
  const shouldPersist =
    opts.persistCache ?? !(process.env.VITEST === "true" && isSameResolvedRoot(resolvedRoot, REPO_ROOT));

  // Ultra-fast watcher clean path: 0 stat calls on the ~1,999 wiki files when within TTL and no dirty events.
  if (
    !forceRevalidate &&
    !bypassDiskCache &&
    cached &&
    !(policy === "reject" && !cached.chatSafe && !cached.firstRejectError) &&
    cached.contentVersion === state.workspaceContentVersion &&
    state.watcherAttached &&
    state.watcherHealthy &&
    !state.fullRescanNeeded &&
    state.builtKnowledgeGen === state.knowledgeDirtyGen &&
    now - state.lastFullVerifyAt < WATCH_FALLBACK_TTL_MS
  ) {
    if (shouldPersist && !persistedEntries.has(cached)) {
      await persistSnapshotAsync(resolvedRoot, cached);
      persistedEntries.add(cached);
    }
    recordRecentSnapshot(resolvedRoot, cached.snapshot);
    return enforcePolicy(cached, policy);
  }

  let inflight = bypassDiskCache ? undefined : inflightBuildsByRoot.get(resolvedRoot);
  if (!inflight) {
    inflight = (async (): Promise<CachedBuildEntry> => {
      // Cold process boot: try shared disk cache (`reader-snapshot.bin` V3) first before scanning/parsing all pages.
      if (!bypassDiskCache && !snapshotsByRoot.has(resolvedRoot)) {
        const startDirtyGen = state.knowledgeDirtyGen;
        const shared = await readSharedSnapshotAsync(resolvedRoot, "skip");
        if (shared && state.knowledgeDirtyGen === startDirtyGen) {
          const hydrated: CachedBuildEntry = {
            ...shared,
            contentVersion: state.workspaceContentVersion,
          };
          persistedEntries.add(hydrated);
          snapshotsByRoot.set(resolvedRoot, hydrated);
          recordRecentSnapshot(resolvedRoot, hydrated.snapshot);
          state.builtKnowledgeGen = startDirtyGen;
          state.lastFullVerifyAt = performance.now();
          state.fullRescanNeeded = false;
          if (policy === "skip" || hydrated.chatSafe || hydrated.firstRejectError) {
            return hydrated;
          }
        }
      }

      for (let attempt = 0; attempt < 4; attempt++) {
        const existing = bypassDiskCache ? undefined : snapshotsByRoot.get(resolvedRoot);
        if (
          !forceRevalidate &&
          !bypassDiskCache &&
          existing?.hydratedFromDiskOnly &&
          !(policy === "reject" && !existing.chatSafe && !existing.firstRejectError) &&
          !state.fullRescanNeeded &&
          state.builtKnowledgeGen === state.knowledgeDirtyGen
        ) {
          const targetGen = state.knowledgeDirtyGen;
          const rawList = existing.snapshot.files
            .filter((f) => f.file.startsWith("raw/"))
            .map((f) => `wiki/${f.file}`);
          let currentStamp: string | undefined;
          try {
            currentStamp = await inputStampAsync(resolvedRoot, rawList);
          } catch {
            currentStamp = undefined;
          }
          if (currentStamp === existing.stamp && state.knowledgeDirtyGen === targetGen) {
            const refreshed: CachedBuildEntry =
              existing.contentVersion === state.workspaceContentVersion
                ? existing
                : { ...existing, contentVersion: state.workspaceContentVersion };
            if (refreshed !== existing) {
              snapshotsByRoot.set(resolvedRoot, refreshed);
            }
            state.lastFullVerifyAt = performance.now();
            recordRecentSnapshot(resolvedRoot, refreshed.snapshot);
            return refreshed;
          }
        }
        const forceFullScan = forceRevalidate || bypassDiskCache || Boolean(existing?.hydratedFromDiskOnly);
        const { changed, targetGen, fullScan, dirtyBatch } = await syncWorkspaceInputsAsync(resolvedRoot, {
          forceFullScan,
        });

        let rawChanged = false;
        if (
          existing &&
          !changed &&
          !existing.hydratedFromDiskOnly &&
          existing.contentVersion === state.workspaceContentVersion
        ) {
          const existingRawPaths = existing.snapshot.files
            .filter((f) => f.file.startsWith("raw/"))
            .map((f) => f.file);
          if (existingRawPaths.length > 0) {
            rawChanged = await syncRawFilesAsync(state, existingRawPaths, fullScan ? undefined : dirtyBatch);
          }
        }

        if (
          existing &&
          !existing.hydratedFromDiskOnly &&
          existing.contentVersion === state.workspaceContentVersion &&
          !changed &&
          !rawChanged &&
          state.knowledgeDirtyGen === targetGen
        ) {
          state.builtKnowledgeGen = targetGen;
          recordRecentSnapshot(resolvedRoot, existing.snapshot);
          return existing;
        }

        let entry: CachedBuildEntry;
        try {
          entry = await assembleSnapshotFromWorkspaceAsync(
            resolvedRoot,
            state,
            fullScan ? undefined : dirtyBatch,
            { persist: shouldPersist, bypassDiskCache },
          );
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          if (msg.includes("在读取时改变") && attempt < 3) {
            state.fullRescanNeeded = true;
            await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
            continue;
          }
          throw error;
        }

        // If a concurrent edit landed while we were building, catch up inside the same singleflight lock.
        if (state.knowledgeDirtyGen !== targetGen && attempt < 3) {
          await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
          continue;
        }

        // Re-verify no interrupted/in-progress publication started mid-assembly before persisting/publishing.
        await checkNoPublishingReviewAsync(resolvedRoot);
        if (shouldPersist) {
          await persistSnapshotAsync(resolvedRoot, entry);
          persistedEntries.add(entry);
        }
        snapshotsByRoot.set(resolvedRoot, entry);
        recordRecentSnapshot(resolvedRoot, entry.snapshot);
        state.builtKnowledgeGen = targetGen;
        return entry;
      }

      throw new Error("知识库在读取时改变，请重试");
    })().finally(() => {
      if (inflightBuildsByRoot.get(resolvedRoot) === inflight) {
        inflightBuildsByRoot.delete(resolvedRoot);
      }
    });
    if (!bypassDiskCache) {
      inflightBuildsByRoot.set(resolvedRoot, inflight);
    }
  }

  const entry = await inflight;
  if (shouldPersist && !persistedEntries.has(entry)) {
    await persistSnapshotAsync(resolvedRoot, entry);
    persistedEntries.add(entry);
  }
  recordRecentSnapshot(resolvedRoot, entry.snapshot);
  return enforcePolicy(entry, policy);
}

/**
 * Lock-free optimistic async read: observes one complete immutable publication without ever acquiring
 * `workflow.lock`. Retries briefly if a concurrent writer flips files mid-read; still refuses
 * interrupted `publishing` reviews (503).
 */
async function readConsistentSnapshot(
  root: string,
  policy: InvalidPagePolicy,
  opts: SnapshotReadOptions = {},
): Promise<Snapshot> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await cachedSnapshotAsync(root, policy, opts);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const transient = msg.includes("在读取时改变") && attempt < 3;
      if (!transient) throw error;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 25 * (attempt + 1)));
    }
  }
  return cachedSnapshotAsync(root, policy, opts);
}

/** Each new request observes one complete publication lock-free; an interrupted publication is unavailable. */
export function readKnowledgeSnapshot(root: string, opts: SnapshotReadOptions = {}): Promise<Snapshot> {
  return readConsistentSnapshot(root, "reject", opts);
}

/** Caller already holds WorkflowStore.locked; shared by atomic result publication checks. */
export function readKnowledgeSnapshotInLock(root: string): Promise<Snapshot> {
  return cachedSnapshotAsync(root, "reject");
}

/** Lock-free reader snapshot base without full `readerSnapshotSchema` / `searchIndex` serialization overhead. */
export function readReaderSnapshotBase(root: string, opts: SnapshotReadOptions = {}): Promise<Snapshot> {
  return readConsistentSnapshot(root, "skip", opts);
}

export type KnowledgeSnapshot = Awaited<ReturnType<typeof readKnowledgeSnapshot>>;

const readerSnapshots = new WeakMap<Snapshot, ReturnType<typeof readerSnapshotSchema.parse>>();

/** Shared lock-free payload for static builds and the live reader API. Invalid pages are skipped, not fatal. */
export async function readReaderSnapshot(root: string, opts: SnapshotReadOptions = {}) {
  const snapshot = await readConsistentSnapshot(root, "skip", opts);
  const cached = readerSnapshots.get(snapshot);
  if (cached) return cached;
  const reader = readerSnapshotSchema.parse({
    ...snapshot,
    pageTexts: snapshot.pageTexts.map((page) => ({ ...page, compiled: snapshot.compiledPages[page.file] })),
    searchIndex: serializeSearchIndex(snapshot.index, snapshot.revision),
  });
  readerSnapshots.set(snapshot, reader);
  return reader;
}

export type LockedEvidenceSnapshot = {
  revision: string;
  registry: Snapshot["registry"];
  pageTexts: Snapshot["pageTexts"];
  files: Snapshot["files"];
};

/** Read-only lock-free view bound to the exact same reader snapshot revision without adding excerpts to GET /api/wiki/pages. */
export async function readLockedEvidenceSnapshot(
  root: string,
  opts: SnapshotReadOptions = {},
): Promise<LockedEvidenceSnapshot> {
  const snapshot = await readConsistentSnapshot(root, "skip", opts);
  return {
    revision: snapshot.revision,
    registry: snapshot.registry,
    pageTexts: snapshot.pageTexts,
    files: snapshot.files,
  };
}

/** Single lock-free consistent read for build/dev plugin so reader manifest and evidence lock never observe torn revisions. */
export async function readReaderSnapshotWithEvidenceLock(root: string, opts: SnapshotReadOptions = {}) {
  const snapshot = await readConsistentSnapshot(root, "skip", opts);
  let reader = readerSnapshots.get(snapshot);
  if (!reader) {
    reader = readerSnapshotSchema.parse({
      ...snapshot,
      pageTexts: snapshot.pageTexts.map((page) => ({ ...page, compiled: snapshot.compiledPages[page.file] })),
      searchIndex: serializeSearchIndex(snapshot.index, snapshot.revision),
    });
    readerSnapshots.set(snapshot, reader);
  }
  const locked: LockedEvidenceSnapshot = {
    revision: snapshot.revision,
    registry: snapshot.registry,
    pageTexts: snapshot.pageTexts,
    files: snapshot.files,
  };
  return { reader, locked };
}

/** Lightweight health probe reusing the async workspace snapshot without serializing a full reader payload. */
export async function readWorkspaceHealthAsync(root: string): Promise<{
  ok: true;
  pages: number;
  revision: string;
}> {
  const snapshot = await readKnowledgeSnapshot(root);
  return { ok: true, pages: snapshot.registry.pages.length, revision: snapshot.revision };
}

export interface MaterializedSandboxState {
  readonly root: string;
  readonly revision: string;
  readonly location: string;
  readonly expectedStamps: Map<string, FileStamp>;
  dirtyGen: number;
  verifiedGen: number;
  watcher?: FSWatcher | undefined;
  watcherRefCount: number;
  watcherHealthy: boolean;
  lastVerifyAt: number;
}

const MAX_TRACKED_SANDBOXES = 8;
const sandboxesByLocation = new Map<string, MaterializedSandboxState>();

function registerSandboxState(state: MaterializedSandboxState): MaterializedSandboxState {
  const key = resolve(state.location);
  const existing = sandboxesByLocation.get(key);
  if (existing && existing !== state) {
    if (existing.watcher && existing.watcher !== state.watcher) {
      existing.watcher.close();
    }
    sandboxesByLocation.delete(key);
  } else if (existing === state) {
    // Refresh LRU recency without touching the active watcher.
    sandboxesByLocation.delete(key);
  }
  sandboxesByLocation.set(key, state);
  while (sandboxesByLocation.size > MAX_TRACKED_SANDBOXES) {
    let evictKey: string | undefined;
    for (const [candidateKey, candidate] of sandboxesByLocation) {
      if (candidateKey !== key && candidate.watcherRefCount === 0) {
        evictKey = candidateKey;
        break;
      }
    }
    if (evictKey === undefined) break;
    const oldest = sandboxesByLocation.get(evictKey);
    oldest?.watcher?.close();
    sandboxesByLocation.delete(evictKey);
  }
  return state;
}

/**
 * Ref-counted per-turn `fs.watch` on a materialized sandbox directory.
 * Automatically closes its OS watcher handle once all concurrent turns finish so Windows
 * directory cleanup (`rmSync`) never hits `EBUSY`.
 */
export function watchSandboxTurn(location: string): {
  readonly isClean: () => boolean;
  readonly dirtyChanged: () => boolean;
  readonly release: () => void;
} {
  const sandbox = sandboxesByLocation.get(resolve(location));
  if (!sandbox) {
    return {
      isClean: () => false,
      dirtyChanged: () => true,
      release: () => {},
    };
  }
  sandbox.watcherRefCount += 1;
  const startDirtyGen = sandbox.dirtyGen;
  if (sandbox.watcher && !sandbox.watcherHealthy) {
    sandbox.watcher.close();
    sandbox.watcher = undefined;
  }
  if (!sandbox.watcher) {
    try {
      const watcher = watch(
        sandbox.location,
        { recursive: true, persistent: false },
        (_eventType, filename) => {
          sandbox.dirtyGen += 1;
          if (!filename) sandbox.watcherHealthy = false;
        },
      );
      watcher.on("error", () => {
        sandbox.watcherHealthy = false;
        sandbox.dirtyGen += 1;
      });
      sandbox.watcher = watcher;
      sandbox.watcherHealthy = true;
    } catch {
      sandbox.watcherHealthy = false;
    }
  }
  let released = false;
  return {
    isClean: () => sandbox.watcherHealthy && sandbox.dirtyGen === startDirtyGen,
    dirtyChanged: () => sandbox.dirtyGen !== startDirtyGen,
    release: () => {
      if (released) return;
      released = true;
      sandbox.watcherRefCount = Math.max(0, sandbox.watcherRefCount - 1);
      if (sandbox.watcherRefCount === 0) {
        sandbox.watcher?.close();
        sandbox.watcher = undefined;
        sandbox.watcherHealthy = false;
      }
    },
  };
}

async function pathExistsAsync(path: string): Promise<boolean> {
  try {
    await accessAsync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Async sandbox integrity verifier replacing synchronous 1,992-file `readFileSync` scans:
 * - Parallel `pLimit(32)` NTFS `FileStamp` (`ino:size:mtimeNs:ctimeNs`) verification against known sandbox stamps
 * - Full byte re-verification for files actually read during the turn (`opts.readFiles`), on first encounter,
 *   when `dirtyGen` changed, or when `WIKI_STRICT_SANDBOX_VERIFY=1` is set.
 */
export async function verifySnapshotAsync(
  root: string,
  location: string,
  snapshot: KnowledgeSnapshot,
  opts: {
    readonly readFiles?: ReadonlySet<string> | undefined;
    readonly forceFullBytes?: boolean | undefined;
  } = {},
): Promise<void> {
  const resolvedRoot = resolve(root);
  const resolvedLocation = resolve(location);
  const relLocation = relative(resolvedRoot, resolvedLocation).replace(/\\/g, "/");
  await localFileAsync(resolvedRoot, relLocation);

  const expected = new Map(snapshot.files.map((p) => [p.file, p.text]));
  const discovered: string[] = [];
  const visit = async (subPath: string): Promise<void> => {
    const relDir = subPath ? `${relLocation}/${subPath}` : relLocation;
    const absDir = await localFileAsync(resolvedRoot, relDir);
    const entries = await readdirAsync(absDir, { withFileTypes: true });
    const subDirs: string[] = [];
    for (const entry of entries) {
      const file = subPath ? `${subPath}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error("快照中存在链接");
      if (entry.isDirectory()) {
        subDirs.push(file);
      } else {
        if (!expected.has(file)) throw new Error("快照被修改或含额外文件");
        discovered.push(file);
      }
    }
    for (const dir of subDirs) {
      await visit(dir);
    }
  };
  await visit("");
  if (discovered.length !== expected.size) throw new Error("快照缺少文件");

  const existingSandbox = sandboxesByLocation.get(resolvedLocation);
  const hasMatchingStamps =
    existingSandbox !== undefined &&
    existingSandbox.root === resolvedRoot &&
    existingSandbox.revision === snapshot.revision &&
    existingSandbox.expectedStamps.size === expected.size;
  const fullBytes =
    Boolean(opts.forceFullBytes) || process.env.WIKI_STRICT_SANDBOX_VERIFY === "1" || !hasMatchingStamps;

  const limit = pLimit(32);
  const nextStamps = fullBytes ? new Map<string, FileStamp>() : undefined;
  await Promise.all(
    discovered.map((file) =>
      limit(async () => {
        const abs = join(resolvedLocation, file);
        const st = await lstatAsync(abs, { bigint: true });
        if (st.isSymbolicLink()) throw new Error("快照中存在链接");
        if (!st.isFile()) throw new Error("快照被修改或含额外文件");
        const stampBefore = formatFileStamp(st);
        if (fullBytes || opts.readFiles?.has(file)) {
          const text = await readFileAsync(abs, "utf8");
          const stAfter = await lstatAsync(abs, { bigint: true });
          if (stAfter.isSymbolicLink() || !stAfter.isFile()) {
            throw new Error("快照被修改或含额外文件");
          }
          const stampAfter = formatFileStamp(stAfter);
          if (stampBefore !== stampAfter || text !== expected.get(file)) {
            throw new Error("快照被修改或含额外文件");
          }
          if (nextStamps) {
            nextStamps.set(file, stampAfter);
          } else if (existingSandbox && existingSandbox.expectedStamps.get(file) !== stampAfter) {
            throw new Error("快照被修改或含额外文件");
          }
        } else if (existingSandbox!.expectedStamps.get(file) !== stampBefore) {
          throw new Error("快照被修改或含额外文件");
        }
      }),
    ),
  );

  if (nextStamps) {
    if (
      existingSandbox &&
      existingSandbox.root === resolvedRoot &&
      existingSandbox.revision === snapshot.revision
    ) {
      existingSandbox.expectedStamps.clear();
      for (const [k, v] of nextStamps) existingSandbox.expectedStamps.set(k, v);
      existingSandbox.verifiedGen = existingSandbox.dirtyGen;
      existingSandbox.lastVerifyAt = performance.now();
      registerSandboxState(existingSandbox);
    } else {
      registerSandboxState({
        root: resolvedRoot,
        revision: snapshot.revision,
        location: resolvedLocation,
        expectedStamps: nextStamps,
        dirtyGen: 0,
        verifiedGen: 0,
        watcherRefCount: 0,
        watcherHealthy: false,
        lastVerifyAt: performance.now(),
      });
    }
  } else if (existingSandbox) {
    existingSandbox.verifiedGen = existingSandbox.dirtyGen;
    existingSandbox.lastVerifyAt = performance.now();
  }
}

/** An atomic ready pointer exposes a complete immutable directory, without a Windows directory rename. */
export async function materializeSnapshot(root: string, snapshot: KnowledgeSnapshot): Promise<string> {
  const store = new WorkflowStore(root);
  const base = "tools/wiki-runtime/knowledge";
  if (!/^[a-f0-9]{64}$/.test(snapshot.revision)) throw new Error("快照版本无效");
  const pointer = await localFileAsync(root, `${base}/${snapshot.revision}.json`);
  const name = `object-${randomUUID()}`;
  const staging = await localFileAsync(root, `${base}/${name}`);
  const verifyTrustedSnapshot = () => {
    if (!trustedSnapshots.has(snapshot) && digest(JSON.stringify(snapshot.files)) !== snapshot.revision) {
      throw new Error("快照内容与版本不一致");
    }
  };
  const readCachedAsync = async (): Promise<string | undefined> => {
    verifyTrustedSnapshot();
    let destination = await localFileAsync(root, `${base}/${snapshot.revision}`);
    if (await pathExistsAsync(pointer)) {
      const object = JSON.parse(await readFileAsync(pointer, "utf8")) as unknown;
      if (typeof object !== "string" || !/^object-[a-f0-9-]{36}$/.test(object)) {
        throw new Error("快照就绪指针无效");
      }
      destination = await localFileAsync(root, `${base}/${object}`);
      if (!(await pathExistsAsync(destination))) throw new Error("快照就绪指针的目录缺失");
    }
    // Previously materialized revisions remain usable with exactly the same bytes and cwd.
    if (await pathExistsAsync(destination)) {
      await verifySnapshotAsync(root, destination, snapshot);
      return destination;
    }
    return undefined;
  };
  // Lock-free fast check for already-materialized immutable snapshot directory.
  const cached = await readCachedAsync();
  if (cached) return cached;
  if (relative(resolve(root, base), resolve(staging)) !== name) {
    throw new Error("快照暂存目录越界");
  }
  let retained = false;
  try {
    await mkdirAsync(staging, { recursive: true });
    const limit = pLimit(32);
    const settled = await Promise.allSettled(
      snapshot.files.map(({ file, text }) =>
        limit(async () => {
          const path = await localFileAsync(staging, file);
          await mkdirAsync(dirname(path), { recursive: true });
          await atomicTextAsync(path, text);
        }),
      ),
    );
    const firstRejected = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (firstRejected) throw firstRejected.reason;
    await verifySnapshotAsync(root, staging, snapshot, { forceFullBytes: true });
    return await store.locked(async () => {
      const other = await readCachedAsync();
      if (other) return other;
      await atomicTextAsync(pointer, JSON.stringify(name));
      retained = true;
      return staging;
    });
  } finally {
    if (!retained && relative(resolve(root, base), resolve(staging)) === name) {
      const stagedState = sandboxesByLocation.get(resolve(staging));
      stagedState?.watcher?.close();
      sandboxesByLocation.delete(resolve(staging));
      await rmAsync(staging, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export function verifySnapshot(root: string, location: string, snapshot: KnowledgeSnapshot): void {
  const expected = new Map(snapshot.files.map((p) => [p.file, p.text]));
  const visit = (path: string) => {
    for (const entry of readdirSync(
      localFile(root, relative(root, join(location, path)).replace(/\\/g, "/")),
      { withFileTypes: true },
    )) {
      const file = path ? `${path}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error("快照中存在链接");
      if (entry.isDirectory()) visit(file);
      else if (expected.get(file) !== readFileSync(join(location, file), "utf8"))
        throw new Error("快照被修改或含额外文件");
      else expected.delete(file);
    }
  };
  visit("");
  if (expected.size) throw new Error("快照缺少文件");
}
