import { createHash } from "node:crypto";
import { type FSWatcher, watch } from "node:fs";
import { lstat as lstatAsync, readdir as readdirAsync, readFile as readFileAsync } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  DIAGRAM_DIR,
  type DiagramProblem,
  type DiagramSpec,
  diagramRefs,
  diagramSpecSchema,
  isNativeSvgSpec,
} from "../scripts/wiki/diagrams";
import { type HandbookSlices, sliceHandbook } from "../scripts/wiki/handbook";
import { validateNativeSvg } from "../scripts/wiki/native-svg";
import { PAGE_DIRS, type PageProblem, parsePage, type WikiPage } from "../scripts/wiki/pages";
import { type Review, readReview } from "../scripts/wiki/review-index";
import { digest } from "../scripts/wiki/workflow";
import { parseRawRef, RAW_SNAPSHOT_RE } from "../src/content/wiki/schema";
import { parseVersionSlice, SLICE_DIR, type VersionSlice } from "../src/content/wiki/slices";

export type FileStamp = `${bigint}:${bigint}:${bigint}:${bigint}`;

export const WATCH_FALLBACK_TTL_MS = Math.max(
  200,
  Number.parseInt(process.env.WIKI_WATCH_TTL_MS ?? "2000", 10) || 2000,
);
const DEFAULT_IO_CONCURRENCY = 32;
const BG_DEBOUNCE_MS = 80;

export interface CachedPageRecord {
  readonly file: string;
  readonly dir: (typeof PAGE_DIRS)[number];
  readonly stamp: FileStamp;
  readonly rawText: string;
  readonly parsed: ReturnType<typeof parsePage>;
  readonly rawRefs: readonly string[];
  readonly diagramIds: readonly string[];
  readonly jsonFileEntry: string;
}

export interface CachedSliceRecord {
  readonly id: string;
  readonly file: string;
  readonly stamp: FileStamp;
  readonly rawText: string;
  readonly slice?: VersionSlice | undefined;
  readonly problem?: PageProblem | undefined;
  readonly jsonFileEntry: string;
}

export interface CachedDiagramRecord {
  readonly id: string;
  readonly specFile: string;
  readonly svgFile: string;
  readonly specStamp?: FileStamp | undefined;
  readonly svgStamp?: FileStamp | undefined;
  readonly specText?: string | undefined;
  readonly svgText?: string | undefined;
  readonly spec?: DiagramSpec | undefined;
  readonly problems: readonly DiagramProblem[];
  readonly jsonSpecEntry?: string | undefined;
  readonly jsonSvgEntry?: string | undefined;
}

export interface CachedRawRecord {
  readonly file: string;
  readonly stamp: FileStamp;
  readonly text: string;
  readonly jsonFileEntry: string;
}

export interface CachedHandbookRecord {
  readonly stamp: FileStamp;
  readonly text: string;
  readonly slices: HandbookSlices;
  readonly jsonFileEntry: string;
}

export interface ReviewSummaryRecord {
  readonly id: string;
  readonly state: Review["state"];
  readonly reason?: string | undefined;
  readonly decision: Review["payload"]["decision"];
  readonly files: string[];
  readonly batchable: boolean;
}

export interface WorkspacePageSummary {
  readonly pageCounts: { concepts: number; params: number; sources: number };
  readonly validPageNames: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly aliases: readonly string[];
  }>;
  readonly namesGen: number;
}

export interface WorkspaceRuntimeState {
  readonly root: string;
  readonly pagesByFile: Map<string, CachedPageRecord>;
  readonly slicesById: Map<string, CachedSliceRecord>;
  readonly diagramsById: Map<string, CachedDiagramRecord>;
  readonly rawByFile: Map<string, CachedRawRecord>;
  readonly reviewSummariesByFile: Map<string, { stamp: FileStamp; summary: ReviewSummaryRecord }>;
  handbook?: CachedHandbookRecord | undefined;

  knowledgeDirtyGen: number;
  builtKnowledgeGen: number;
  readonly knowledgeDirtyPaths: Set<string>;
  statusDirtyGen: number;
  workspaceContentVersion: number;
  fullRescanNeeded: boolean;
  pagesSyncedGen: number;
  namesGen: number;
  cachedPageSummary?: WorkspacePageSummary | undefined;

  watcher?: FSWatcher | undefined;
  watcherRefCount: number;
  watcherAttached: boolean;
  watcherHealthy: boolean;
  lastFullVerifyAt: number;
  bgTimer?: ReturnType<typeof setTimeout> | undefined;
  bgCallback?: (() => void) | undefined;

  inflightSync?: Promise<void> | undefined;
  inflightPageSummary?: Promise<WorkspacePageSummary> | undefined;
}

const statesByRoot = new Map<string, WorkspaceRuntimeState>();
let nextWorkspaceContentVersion = 1;
const MAX_DIRTY_PATHS = 512;

function bumpContentVersion(state: WorkspaceRuntimeState): void {
  state.workspaceContentVersion = ++nextWorkspaceContentVersion;
}

function addKnowledgeDirtyPath(state: WorkspaceRuntimeState, norm: string): void {
  if (state.fullRescanNeeded) return;
  if (state.knowledgeDirtyPaths.size >= MAX_DIRTY_PATHS) {
    state.fullRescanNeeded = true;
    state.knowledgeDirtyPaths.clear();
    return;
  }
  state.knowledgeDirtyPaths.add(norm);
}

export function pLimit(concurrency = DEFAULT_IO_CONCURRENCY) {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    active -= 1;
    queue.shift()?.();
  };
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= concurrency) {
      await new Promise<void>((r) => queue.push(r));
    }
    active += 1;
    try {
      return await fn();
    } finally {
      next();
    }
  };
}

export function formatFileStamp(st: {
  ino: bigint;
  size: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
}): FileStamp {
  return `${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
}

export async function fileStampAsync(absPath: string): Promise<FileStamp> {
  const st = await lstatAsync(absPath, { bigint: true });
  if (st.isSymbolicLink()) throw new Error(`审阅路径不接受符号链接：${absPath}`);
  if (!st.isFile()) throw new Error(`需要普通文件：${absPath}`);
  return formatFileStamp(st);
}

export async function tryFileStampAsync(absPath: string): Promise<FileStamp | undefined> {
  try {
    const st = await lstatAsync(absPath, { bigint: true });
    if (st.isSymbolicLink()) throw new Error(`审阅路径不接受符号链接：${absPath}`);
    if (!st.isFile()) return undefined;
    return formatFileStamp(st);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** Verify root and every ancestor segment of `relPath` has no symlinks (async equivalent of `localFile`). */
export async function localFileAsync(root: string, relPath: string): Promise<string> {
  if (
    !relPath ||
    relPath.includes("\\") ||
    relPath.split("/").some((p) => !p || p === "." || p === ".." || p.includes(":"))
  ) {
    throw new Error(`非法审阅路径：${relPath}`);
  }
  let current = resolve(root);
  const rootStat = await lstatAsync(current);
  if (rootStat.isSymbolicLink()) throw new Error("审阅根目录不接受符号链接");
  for (const part of relPath.split("/")) {
    current = join(current, part);
    try {
      const st = await lstatAsync(current);
      if (st.isSymbolicLink()) throw new Error(`审阅路径不接受符号链接：${relPath}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return current;
}

/** Verify a directory under `root` exists and has no symlink ancestors; returns null when missing. */
export async function verifySafeDirAsync(root: string, relDir: string): Promise<string | null> {
  const full = await localFileAsync(root, relDir);
  try {
    const st = await lstatAsync(full);
    if (st.isSymbolicLink()) throw new Error(`审阅路径不接受符号链接：${relDir}`);
    if (!st.isDirectory()) return null;
    return full;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function readTextConsistentAsync(
  absPath: string,
  expectedInitialStamp?: FileStamp,
): Promise<{ stamp: FileStamp; text: string }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const before =
        expectedInitialStamp && attempt === 0 ? expectedInitialStamp : await fileStampAsync(absPath);
      const text = await readFileAsync(absPath, "utf8");
      const after = await fileStampAsync(absPath);
      if (before === after) return { stamp: after, text };
      if (attempt === 3) throw new Error(`知识库在读取时改变，请重试：${absPath}`);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const transient = (code === "EBUSY" || code === "EPERM" || code === "EACCES") && attempt < 3;
      if (!transient) throw error;
    }
    await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
  }
  throw new Error(`知识库在读取时改变，请重试：${absPath}`);
}

export function getWorkspaceState(root: string): WorkspaceRuntimeState {
  const resolved = resolve(root);
  let state = statesByRoot.get(resolved);
  if (!state) {
    state = {
      root: resolved,
      pagesByFile: new Map(),
      slicesById: new Map(),
      diagramsById: new Map(),
      rawByFile: new Map(),
      reviewSummariesByFile: new Map(),
      knowledgeDirtyGen: 1,
      builtKnowledgeGen: 0,
      knowledgeDirtyPaths: new Set(),
      statusDirtyGen: 1,
      workspaceContentVersion: ++nextWorkspaceContentVersion,
      fullRescanNeeded: true,
      pagesSyncedGen: 0,
      namesGen: 1,
      watcherRefCount: 0,
      watcherAttached: false,
      watcherHealthy: false,
      lastFullVerifyAt: 0,
    };
    statesByRoot.set(resolved, state);
  }
  return state;
}

export function clearWorkspaceCache(root?: string): void {
  if (root) {
    const resolved = resolve(root);
    const state = statesByRoot.get(resolved);
    if (state) {
      if (state.bgTimer) clearTimeout(state.bgTimer);
      state.watcher?.close();
      statesByRoot.delete(resolved);
    }
    return;
  }
  for (const state of statesByRoot.values()) {
    if (state.bgTimer) clearTimeout(state.bgTimer);
    state.watcher?.close();
  }
  statesByRoot.clear();
}

export function computeStreamingFilesRevision(
  entries: readonly { file: string; jsonFileEntry: string }[],
): string {
  const sorted = [...entries].sort((a, b) => a.file.localeCompare(b.file));
  const hash = createHash("sha256");
  hash.update("[");
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0) hash.update(",");
    hash.update(sorted[i]!.jsonFileEntry);
  }
  hash.update("]");
  return hash.digest("hex");
}

const TEMP_FILE_RE = /\.(?:[a-f0-9-]{36}\.)?tmp$/i;
const IGNORED_JOB_PREFIXES = [
  "_jobs/chat-sessions/",
  "_jobs/drops/runs/",
  "_jobs/compilations/",
  "_jobs/coverage/",
  "_jobs/decisions/",
  "_jobs/answers/",
  "_jobs/answer-saves/",
];
const STATUS_ONLY_PREFIXES = ["_jobs/budget/", "_jobs/sync/", "_jobs/queue/", "warnings/"];

function normalizeWikiRelPath(raw: string): string {
  let p = raw.replaceAll("\\", "/").replace(/^\/+/, "");
  if (p.startsWith("wiki/")) p = p.slice(5);
  return p;
}

export function classifyWikiRelPath(raw: string): "ignore" | "knowledge" | "status" | "full" {
  const path = normalizeWikiRelPath(raw);
  if (!path || TEMP_FILE_RE.test(path)) return "ignore";
  if (IGNORED_JOB_PREFIXES.some((prefix) => path === prefix.slice(0, -1) || path.startsWith(prefix))) {
    return "ignore";
  }
  if (
    path === "sync.config.json" ||
    path === "sync.config.local.json" ||
    path === "_gaps.json" ||
    STATUS_ONLY_PREFIXES.some((prefix) => path === prefix.slice(0, -1) || path.startsWith(prefix))
  ) {
    return "status";
  }
  if (
    path === "HANDBOOK.md" ||
    path.startsWith("concepts/") ||
    path.startsWith("params/") ||
    path.startsWith("sources/") ||
    path.startsWith(`${DIAGRAM_DIR}/`) ||
    path.startsWith(`${SLICE_DIR}/`) ||
    path.startsWith("raw/") ||
    path.startsWith("_jobs/reviews/") ||
    path === "_jobs/reviews"
  ) {
    return "knowledge";
  }
  if (
    path === "concepts" ||
    path === "params" ||
    path === "sources" ||
    path === DIAGRAM_DIR ||
    path === SLICE_DIR ||
    path === "raw"
  ) {
    return "full";
  }
  return "ignore";
}

function scheduleBgWarm(state: WorkspaceRuntimeState): void {
  if (!state.bgCallback) return;
  if (state.bgTimer) clearTimeout(state.bgTimer);
  state.bgTimer = setTimeout(() => {
    state.bgTimer = undefined;
    state.bgCallback?.();
  }, BG_DEBOUNCE_MS);
  state.bgTimer.unref();
}

/** Synchronous write hook called by in-process writers for 0 ms read-your-writes consistency. */
export function markWorkspaceDirty(root: string, relPaths?: readonly string[]): void {
  const state = statesByRoot.get(resolve(root));
  if (!state) return;
  if (!relPaths || relPaths.length === 0) {
    state.fullRescanNeeded = true;
    state.knowledgeDirtyGen += 1;
    state.statusDirtyGen += 1;
    scheduleBgWarm(state);
    return;
  }
  let touchedKnowledge = false;
  let touchedStatus = false;
  for (const raw of relPaths) {
    const norm = normalizeWikiRelPath(raw);
    const kind = classifyWikiRelPath(norm);
    if (kind === "ignore") continue;
    if (kind === "full") {
      state.fullRescanNeeded = true;
      touchedKnowledge = true;
      touchedStatus = true;
    } else if (kind === "knowledge") {
      addKnowledgeDirtyPath(state, norm);
      touchedKnowledge = true;
      touchedStatus = true;
    } else if (kind === "status") {
      touchedStatus = true;
    }
  }
  if (touchedKnowledge) {
    state.knowledgeDirtyGen += 1;
    scheduleBgWarm(state);
  }
  if (touchedStatus) {
    state.statusDirtyGen += 1;
  }
}

export function attachWorkspaceWatcher(
  root: string,
  opts: { readonly onBackgroundChange?: (() => void) | undefined } = {},
): () => void {
  const state = getWorkspaceState(root);
  state.watcherRefCount += 1;
  if (opts.onBackgroundChange) {
    state.bgCallback = opts.onBackgroundChange;
  }
  if (!state.watcherAttached) {
    state.watcherAttached = true;
    const wikiDir = join(state.root, "wiki");
    try {
      const watcher = watch(wikiDir, { recursive: true, persistent: false }, (eventType, filename) => {
        if (!filename) {
          state.fullRescanNeeded = true;
          state.watcherHealthy = false;
          state.knowledgeDirtyGen += 1;
          state.statusDirtyGen += 1;
          scheduleBgWarm(state);
          return;
        }
        const norm = normalizeWikiRelPath(String(filename));
        const kind = classifyWikiRelPath(norm);
        if (kind === "ignore") return;
        if (kind === "full" || (eventType === "rename" && !norm.includes("."))) {
          state.fullRescanNeeded = true;
          state.knowledgeDirtyGen += 1;
          state.statusDirtyGen += 1;
          scheduleBgWarm(state);
          return;
        }
        if (kind === "knowledge") {
          addKnowledgeDirtyPath(state, norm);
          state.knowledgeDirtyGen += 1;
          state.statusDirtyGen += 1;
          scheduleBgWarm(state);
        } else if (kind === "status") {
          state.statusDirtyGen += 1;
        }
      });
      watcher.on("error", () => {
        state.watcherHealthy = false;
        state.fullRescanNeeded = true;
        state.knowledgeDirtyGen += 1;
        state.statusDirtyGen += 1;
      });
      state.watcher = watcher;
      state.watcherHealthy = true;
    } catch {
      // Missing wiki dir or platform without recursive fs.watch: degrade cleanly to TTL/async scan.
      state.watcherHealthy = false;
    }
  }
  let detached = false;
  return () => {
    if (detached) return;
    detached = true;
    detachWorkspaceWatcher(root);
  };
}

export function detachWorkspaceWatcher(root: string): void {
  const state = statesByRoot.get(resolve(root));
  if (!state) return;
  state.watcherRefCount = Math.max(0, state.watcherRefCount - 1);
  if (state.watcherRefCount === 0) {
    if (state.bgTimer) {
      clearTimeout(state.bgTimer);
      state.bgTimer = undefined;
    }
    state.bgCallback = undefined;
    state.watcher?.close();
    state.watcher = undefined;
    state.watcherAttached = false;
    state.watcherHealthy = false;
  }
}

export async function listReviewSummariesAsync(root: string): Promise<ReviewSummaryRecord[]> {
  const state = getWorkspaceState(root);
  const dir = await verifySafeDirAsync(state.root, "wiki/_jobs/reviews");
  if (!dir) {
    state.reviewSummariesByFile.clear();
    return [];
  }
  const dirents = await readdirAsync(dir, { withFileTypes: true });
  const names = dirents
    .filter((d) => {
      if (!/^[a-f0-9]{64}\.json$/.test(d.name)) return false;
      if (d.isSymbolicLink()) {
        throw new Error(`审阅路径不接受符号链接：wiki/_jobs/reviews/${d.name}`);
      }
      return true;
    })
    .map((d) => d.name)
    .sort();
  const limit = pLimit(16);
  const next = new Map<string, { stamp: FileStamp; summary: ReviewSummaryRecord }>();
  const summaries = await Promise.all(
    names.map((name) =>
      limit(async () => {
        const abs = join(dir, name);
        const stamp = await fileStampAsync(abs);
        const cached = state.reviewSummariesByFile.get(name);
        if (cached && cached.stamp === stamp) {
          next.set(name, cached);
          return cached.summary;
        }
        const review = readReview(state.root, name.slice(0, -5));
        const summary: ReviewSummaryRecord = {
          id: review.id,
          state: review.state,
          ...(review.reason !== undefined ? { reason: review.reason } : {}),
          decision: review.payload.decision,
          files: review.payload.writes.map((w) => w.path),
          batchable: !review.payload.batch && !review.payload.drop,
        };
        const entry = { stamp, summary };
        next.set(name, entry);
        return summary;
      }),
    ),
  );
  state.reviewSummariesByFile.clear();
  for (const [k, v] of next) state.reviewSummariesByFile.set(k, v);
  return summaries;
}

/** Always verifies `wiki/_jobs/reviews` asynchronously (<0.15 ms) so cross-process interrupted publications immediately return 503. */
export async function checkNoPublishingReviewAsync(root: string): Promise<void> {
  const summaries = await listReviewSummariesAsync(root);
  if (summaries.some((r) => r.state === "publishing")) {
    throw new Error("知识库发布尚未恢复，暂不接受新问答");
  }
}

export function extractPageAssetRefs(page: WikiPage): {
  readonly rawRefs: readonly string[];
  readonly diagramIds: readonly string[];
} {
  const rawSet = new Set<string>(page.fm.rawSources ?? []);
  for (const ref of page.fm.sources) {
    const parsedRaw = parseRawRef(ref);
    if (parsedRaw) rawSet.add(parsedRaw.path);
  }
  return {
    rawRefs: [...rawSet],
    diagramIds: [...new Set(diagramRefs(page.body))],
  };
}

function buildCachedPageRecord(
  file: string,
  dir: (typeof PAGE_DIRS)[number],
  stamp: FileStamp,
  rawText: string,
): CachedPageRecord {
  const parsed = parsePage(file, rawText);
  let rawRefs: readonly string[] = [];
  let diagramIds: readonly string[] = [];
  if (parsed.page && !parsed.problems.length) {
    const refs = extractPageAssetRefs(parsed.page);
    rawRefs = refs.rawRefs;
    diagramIds = refs.diagramIds;
  }
  return {
    file,
    dir,
    stamp,
    rawText,
    parsed,
    rawRefs,
    diagramIds,
    jsonFileEntry: JSON.stringify({ file, text: rawText }),
  };
}

function rebuildPageSummary(state: WorkspaceRuntimeState): WorkspacePageSummary {
  const counts = { concepts: 0, params: 0, sources: 0 };
  const validPageNames: {
    readonly id: string;
    readonly title: string;
    readonly aliases: readonly string[];
  }[] = [];
  const sortedFiles = [...state.pagesByFile.keys()].sort();
  for (const file of sortedFiles) {
    const rec = state.pagesByFile.get(file)!;
    counts[rec.dir] += 1;
    if (rec.parsed.page) {
      validPageNames.push({
        id: rec.parsed.page.fm.id,
        title: rec.parsed.page.fm.title,
        aliases: rec.parsed.page.fm.aliases,
      });
    }
  }
  const summary: WorkspacePageSummary = {
    pageCounts: counts,
    validPageNames,
    namesGen: state.namesGen,
  };
  state.cachedPageSummary = summary;
  return summary;
}

async function refreshSinglePageFileAsync(
  state: WorkspaceRuntimeState,
  dir: (typeof PAGE_DIRS)[number],
  name: string,
): Promise<boolean> {
  const file = `${dir}/${name}`;
  const abs = await localFileAsync(state.root, `wiki/${file}`);
  const stamp = await tryFileStampAsync(abs);
  if (!stamp) {
    const deleted = state.pagesByFile.delete(file);
    if (deleted) bumpContentVersion(state);
    return deleted;
  }
  const prev = state.pagesByFile.get(file);
  if (prev && prev.stamp === stamp) return false;
  const { stamp: finalStamp, text } = await readTextConsistentAsync(abs, stamp);
  const nextRec = buildCachedPageRecord(file, dir, finalStamp, text);
  state.pagesByFile.set(file, nextRec);
  bumpContentVersion(state);
  return true;
}

export async function syncPagesAsync(
  state: WorkspaceRuntimeState,
  dirtyFiles?: ReadonlySet<string>,
): Promise<boolean> {
  const limit = pLimit(DEFAULT_IO_CONCURRENCY);
  let changed = false;

  if (dirtyFiles && dirtyFiles.size > 0) {
    const targets: Array<{ dir: (typeof PAGE_DIRS)[number]; name: string }> = [];
    for (const rel of dirtyFiles) {
      for (const dir of PAGE_DIRS) {
        if (rel.startsWith(`${dir}/`) && rel.endsWith(".md")) {
          const name = rel.slice(dir.length + 1);
          if (!name.includes("/")) targets.push({ dir, name });
        }
      }
    }
    const results = await Promise.all(
      targets.map((t) => limit(() => refreshSinglePageFileAsync(state, t.dir, t.name))),
    );
    changed = results.some(Boolean);
  } else {
    const seen = new Set<string>();
    const entries: Array<{ dir: (typeof PAGE_DIRS)[number]; absDir: string; name: string; file: string }> =
      [];
    for (const dir of PAGE_DIRS) {
      const absDir = await verifySafeDirAsync(state.root, `wiki/${dir}`);
      if (!absDir) continue;
      const dirents = await readdirAsync(absDir, { withFileTypes: true });
      const names = dirents
        .filter((d) => {
          if (d.isSymbolicLink() && d.name.endsWith(".md")) {
            throw new Error(`审阅路径不接受符号链接：wiki/${dir}/${d.name}`);
          }
          return d.name.endsWith(".md");
        })
        .map((d) => d.name)
        .sort();
      for (const name of names) {
        const file = `${dir}/${name}`;
        seen.add(file);
        entries.push({ dir, absDir, name, file });
      }
    }
    const results = await Promise.all(
      entries.map(({ dir, absDir, name, file }) =>
        limit(async () => {
          const abs = join(absDir, name);
          const stamp = await fileStampAsync(abs);
          const prev = state.pagesByFile.get(file);
          if (prev && prev.stamp === stamp) return false;
          const { stamp: finalStamp, text } = await readTextConsistentAsync(abs, stamp);
          state.pagesByFile.set(file, buildCachedPageRecord(file, dir, finalStamp, text));
          bumpContentVersion(state);
          return true;
        }),
      ),
    );
    if (results.some(Boolean)) changed = true;
    for (const existing of [...state.pagesByFile.keys()]) {
      if (!seen.has(existing)) {
        state.pagesByFile.delete(existing);
        bumpContentVersion(state);
        changed = true;
      }
    }
  }

  if (changed || !state.cachedPageSummary) {
    state.namesGen += 1;
    rebuildPageSummary(state);
  }
  return changed;
}

async function syncSlicesAsync(
  state: WorkspaceRuntimeState,
  dirtyFiles?: ReadonlySet<string>,
): Promise<boolean> {
  const limit = pLimit(DEFAULT_IO_CONCURRENCY);
  let changed = false;

  const loadSlice = async (abs: string, name: string): Promise<boolean> => {
    const id = basename(name, ".yaml");
    const file = `${SLICE_DIR}/${name}`;
    const stamp = await tryFileStampAsync(abs);
    if (!stamp) {
      const deleted = state.slicesById.delete(id);
      if (deleted) bumpContentVersion(state);
      return deleted;
    }
    const prev = state.slicesById.get(id);
    if (prev && prev.stamp === stamp) return false;
    const { stamp: finalStamp, text } = await readTextConsistentAsync(abs, stamp);
    const jsonFileEntry = JSON.stringify({ file, text });
    try {
      const slice = parseVersionSlice(text, id);
      state.slicesById.set(id, { id, file, stamp: finalStamp, rawText: text, slice, jsonFileEntry });
    } catch (e) {
      state.slicesById.set(id, {
        id,
        file,
        stamp: finalStamp,
        rawText: text,
        problem: { file, rule: "slice-schema", message: (e as Error).message },
        jsonFileEntry,
      });
    }
    bumpContentVersion(state);
    return true;
  };

  if (dirtyFiles && dirtyFiles.size > 0) {
    const names: string[] = [];
    for (const rel of dirtyFiles) {
      if (rel.startsWith(`${SLICE_DIR}/`) && rel.endsWith(".yaml")) {
        const name = rel.slice(SLICE_DIR.length + 1);
        if (!name.includes("/")) names.push(name);
      }
    }
    if (names.length === 0) return false;
    const results = await Promise.all(
      names.map((name) =>
        limit(async () => {
          const abs = await localFileAsync(state.root, `wiki/${SLICE_DIR}/${name}`);
          return loadSlice(abs, name);
        }),
      ),
    );
    changed = results.some(Boolean);
    return changed;
  }

  const absDir = await verifySafeDirAsync(state.root, `wiki/${SLICE_DIR}`);
  if (!absDir) {
    if (state.slicesById.size > 0) {
      state.slicesById.clear();
      bumpContentVersion(state);
      return true;
    }
    return false;
  }
  const dirents = await readdirAsync(absDir, { withFileTypes: true });
  const names = dirents
    .filter((d) => {
      if (d.isSymbolicLink() && d.name.endsWith(".yaml")) {
        throw new Error(`审阅路径不接受符号链接：wiki/${SLICE_DIR}/${d.name}`);
      }
      return d.name.endsWith(".yaml");
    })
    .map((d) => d.name)
    .sort();
  const seen = new Set(names.map((n) => basename(n, ".yaml")));
  const results = await Promise.all(names.map((name) => limit(() => loadSlice(join(absDir, name), name))));
  if (results.some(Boolean)) changed = true;
  for (const id of [...state.slicesById.keys()]) {
    if (!seen.has(id)) {
      state.slicesById.delete(id);
      bumpContentVersion(state);
      changed = true;
    }
  }
  return changed;
}

async function parseDiagramPairAsync(
  absDir: string,
  id: string,
  hasYaml: boolean,
  hasSvg: boolean,
  prev?: CachedDiagramRecord,
): Promise<{ record: CachedDiagramRecord; changed: boolean }> {
  const specFile = `${DIAGRAM_DIR}/${id}.yaml`;
  const svgFile = `${DIAGRAM_DIR}/${id}.svg`;
  const specDiskPath = join(absDir, `${id}.yaml`);
  const svgDiskPath = join(absDir, `${id}.svg`);
  if (!hasYaml) {
    const svgStat = hasSvg
      ? await lstatAsync(svgDiskPath, { bigint: true }).catch(() => undefined)
      : undefined;
    const svgStamp =
      svgStat && !svgStat.isSymbolicLink() && svgStat.isFile() ? formatFileStamp(svgStat) : undefined;
    const problem: DiagramProblem = {
      file: svgFile,
      rule: "diagram-spec",
      message: `SVG 缺少同名伴生元数据 ${specFile}`,
    };
    const unchanged =
      prev &&
      !prev.specStamp &&
      prev.svgStamp === svgStamp &&
      prev.problems.length === 1 &&
      prev.problems[0]?.file === svgFile;
    return {
      record: { id, specFile, svgFile, svgStamp, problems: [problem] },
      changed: !unchanged,
    };
  }

  const specStat = await lstatAsync(specDiskPath, { bigint: true }).catch(() => undefined);
  if (!specStat || specStat.isSymbolicLink() || !specStat.isFile()) {
    return {
      record: {
        id,
        specFile,
        svgFile,
        problems: [
          { file: specFile, rule: "diagram-spec", message: `不接受符号链接或非常规文件 ${specFile}` },
        ],
      },
      changed: true,
    };
  }
  const specStamp = formatFileStamp(specStat);
  const svgStat = hasSvg ? await lstatAsync(svgDiskPath, { bigint: true }).catch(() => undefined) : undefined;
  const svgStamp =
    svgStat && !svgStat.isSymbolicLink() && svgStat.isFile() ? formatFileStamp(svgStat) : undefined;

  if (prev && prev.specStamp === specStamp && prev.svgStamp === svgStamp && (!hasSvg || Boolean(svgStamp))) {
    return { record: prev, changed: false };
  }

  const { stamp: finalSpecStamp, text: specText } = await readTextConsistentAsync(specDiskPath, specStamp);
  const problems: DiagramProblem[] = [];
  let parsedYaml: unknown;
  try {
    parsedYaml = parseYaml(specText);
  } catch (e) {
    return {
      record: {
        id,
        specFile,
        svgFile,
        specStamp: finalSpecStamp,
        svgStamp,
        specText,
        problems: [{ file: specFile, rule: "diagram-spec", message: (e as Error).message }],
      },
      changed: true,
    };
  }
  const parsed = diagramSpecSchema.safeParse(parsedYaml);
  if (!parsed.success) {
    problems.push({
      file: specFile,
      rule: "diagram-spec",
      message: parsed.error.issues.map((i) => `${i.path.join(".") || "(根)"}: ${i.message}`).join("；"),
    });
    return {
      record: { id, specFile, svgFile, specStamp: finalSpecStamp, svgStamp, specText, problems },
      changed: true,
    };
  }
  if (parsed.data.id !== id) {
    problems.push({
      file: specFile,
      rule: "diagram-spec",
      message: `文件名 ${id} 与 spec 的 id ${parsed.data.id} 不一致`,
    });
    if (isNativeSvgSpec(parsed.data)) {
      return {
        record: { id, specFile, svgFile, specStamp: finalSpecStamp, svgStamp, specText, problems },
        changed: true,
      };
    }
  }

  let svgText: string | undefined;
  let finalSvgStamp: FileStamp | undefined = svgStamp;
  if (isNativeSvgSpec(parsed.data)) {
    if (!svgStat) {
      problems.push({
        file: specFile,
        rule: "diagram-missing",
        message: `原生 SVG 图缺少同名配套文件 ${svgFile}`,
      });
      return {
        record: { id, specFile, svgFile, specStamp: finalSpecStamp, specText, problems },
        changed: true,
      };
    }
    if (svgStat.isSymbolicLink() || !svgStat.isFile()) {
      problems.push({
        file: svgFile,
        rule: "diagram-spec",
        message: `原生 SVG 图不接受符号链接或非常规文件 ${svgFile}`,
      });
      return {
        record: { id, specFile, svgFile, specStamp: finalSpecStamp, specText, problems },
        changed: true,
      };
    }
    const readSvg = await readTextConsistentAsync(svgDiskPath, svgStamp);
    finalSvgStamp = readSvg.stamp;
    svgText = readSvg.text;
    const svgIssues = validateNativeSvg(svgText, parsed.data.size);
    if (svgIssues.length) {
      problems.push({ file: svgFile, rule: "diagram-spec", message: svgIssues.join("；") });
      return {
        record: {
          id,
          specFile,
          svgFile,
          specStamp: finalSpecStamp,
          svgStamp: finalSvgStamp,
          specText,
          svgText,
          problems,
        },
        changed: true,
      };
    }
  } else if (svgStamp) {
    const readSvg = await readTextConsistentAsync(svgDiskPath, svgStamp);
    finalSvgStamp = readSvg.stamp;
    svgText = readSvg.text;
  }

  return {
    record: {
      id,
      specFile,
      svgFile,
      specStamp: finalSpecStamp,
      svgStamp: finalSvgStamp,
      specText,
      svgText,
      spec: parsed.data,
      problems,
      jsonSpecEntry: JSON.stringify({ file: specFile, text: specText }),
      ...(svgText !== undefined ? { jsonSvgEntry: JSON.stringify({ file: svgFile, text: svgText }) } : {}),
    },
    changed: true,
  };
}

async function syncDiagramsAsync(
  state: WorkspaceRuntimeState,
  dirtyFiles?: ReadonlySet<string>,
): Promise<boolean> {
  if (dirtyFiles && dirtyFiles.size > 0) {
    let hasDiagramDirty = false;
    for (const rel of dirtyFiles) {
      if (rel.startsWith(`${DIAGRAM_DIR}/`)) {
        hasDiagramDirty = true;
        break;
      }
    }
    if (!hasDiagramDirty) return false;
  }

  const absDir = await verifySafeDirAsync(state.root, `wiki/${DIAGRAM_DIR}`);
  if (!absDir) {
    if (state.diagramsById.size > 0) {
      state.diagramsById.clear();
      bumpContentVersion(state);
      return true;
    }
    return false;
  }
  const entries = (await readdirAsync(absDir)).sort();
  const yamlIds = new Set<string>();
  const svgIds = new Set<string>();
  const allIds = new Set<string>();
  for (const name of entries) {
    if (name.endsWith(".yaml")) {
      const id = name.slice(0, -".yaml".length);
      yamlIds.add(id);
      allIds.add(id);
    } else if (name.endsWith(".svg")) {
      const id = name.slice(0, -".svg".length);
      svgIds.add(id);
      allIds.add(id);
    }
  }

  const limit = pLimit(DEFAULT_IO_CONCURRENCY);
  let changed = false;
  const targetIds =
    dirtyFiles && dirtyFiles.size > 0
      ? [...allIds].filter(
          (id) =>
            !state.diagramsById.has(id) ||
            dirtyFiles.has(`${DIAGRAM_DIR}/${id}.yaml`) ||
            dirtyFiles.has(`${DIAGRAM_DIR}/${id}.svg`),
        )
      : [...allIds];

  const results = await Promise.all(
    targetIds.map((id) =>
      limit(async () => {
        const res = await parseDiagramPairAsync(
          absDir,
          id,
          yamlIds.has(id),
          svgIds.has(id),
          state.diagramsById.get(id),
        );
        state.diagramsById.set(id, res.record);
        if (res.changed) bumpContentVersion(state);
        return res.changed;
      }),
    ),
  );
  if (results.some(Boolean)) changed = true;
  for (const id of [...state.diagramsById.keys()]) {
    if (!allIds.has(id)) {
      state.diagramsById.delete(id);
      bumpContentVersion(state);
      changed = true;
    }
  }
  return changed;
}

async function syncHandbookAsync(
  state: WorkspaceRuntimeState,
  dirtyFiles?: ReadonlySet<string>,
): Promise<boolean> {
  if (dirtyFiles && dirtyFiles.size > 0 && state.handbook && !dirtyFiles.has("HANDBOOK.md")) {
    return false;
  }
  const abs = await localFileAsync(state.root, "wiki/HANDBOOK.md");
  const stamp = await fileStampAsync(abs);
  if (state.handbook && state.handbook.stamp === stamp) return false;
  const { stamp: finalStamp, text } = await readTextConsistentAsync(abs, stamp);
  state.handbook = {
    stamp: finalStamp,
    text,
    slices: sliceHandbook(text),
    jsonFileEntry: JSON.stringify({ file: "HANDBOOK.md", text }),
  };
  bumpContentVersion(state);
  return true;
}

export async function syncRawFilesAsync(
  state: WorkspaceRuntimeState,
  rawPaths: readonly string[],
  dirtyFiles?: ReadonlySet<string>,
): Promise<boolean> {
  if (rawPaths.length === 0) return false;
  const rawDirAbs = await verifySafeDirAsync(state.root, "wiki/raw");
  if (!rawDirAbs) {
    throw new Error(`raw 快照不存在：${rawPaths[0]}`);
  }
  const limit = pLimit(DEFAULT_IO_CONCURRENCY);
  let changed = false;
  const targets =
    dirtyFiles && dirtyFiles.size > 0
      ? rawPaths.filter((p) => !state.rawByFile.has(p) || dirtyFiles.has(p))
      : rawPaths;

  const results = await Promise.all(
    targets.map((relPath) =>
      limit(async () => {
        const match = RAW_SNAPSHOT_RE.exec(relPath);
        if (!match) throw new Error(`非法 raw 快照路径：${relPath}`);
        const abs = join(rawDirAbs, relPath.slice(4));
        const st = await lstatAsync(abs, { bigint: true }).catch((err: NodeJS.ErrnoException) => {
          if (err.code === "ENOENT") throw new Error(`raw 快照不存在：${relPath}`);
          throw err;
        });
        if (st.isSymbolicLink() || !st.isFile()) {
          throw new Error(`raw 快照路径不是普通文件：${relPath}`);
        }
        const stamp = formatFileStamp(st);
        const prev = state.rawByFile.get(relPath);
        if (prev && prev.stamp === stamp) return false;
        const bytes = await readFileAsync(abs);
        const afterStamp = await fileStampAsync(abs);
        if (afterStamp !== stamp) throw new Error(`知识库在读取时改变，请重试：${relPath}`);
        if (digest(bytes) !== match[1]) throw new Error(`raw 快照 hash 不符：${relPath}`);
        const text = bytes.toString("utf8");
        state.rawByFile.set(relPath, {
          file: relPath,
          stamp: afterStamp,
          text,
          jsonFileEntry: JSON.stringify({ file: relPath, text }),
        });
        bumpContentVersion(state);
        return true;
      }),
    ),
  );
  if (results.some(Boolean)) changed = true;
  return changed;
}

/**
 * Lightweight page-index refresh for `server/status.ts`:
 * shares `WorkspaceRuntimeState.pagesByFile` without requiring `HANDBOOK.md`, diagrams, slices, or `structuredClone`.
 */
export async function readWorkspacePageSummaryForStatusAsync(root: string): Promise<WorkspacePageSummary> {
  const state = getWorkspaceState(root);
  const now = performance.now();
  const canTrustWatcher =
    state.watcherAttached &&
    state.watcherHealthy &&
    !state.fullRescanNeeded &&
    state.pagesSyncedGen === state.knowledgeDirtyGen &&
    now - state.lastFullVerifyAt < WATCH_FALLBACK_TTL_MS &&
    state.cachedPageSummary !== undefined;
  if (canTrustWatcher) {
    return state.cachedPageSummary!;
  }
  if (state.inflightPageSummary) return state.inflightPageSummary;
  const task = (async () => {
    const useTargeted =
      state.watcherAttached &&
      state.watcherHealthy &&
      !state.fullRescanNeeded &&
      state.pagesSyncedGen > 0 &&
      now - state.lastFullVerifyAt < WATCH_FALLBACK_TTL_MS &&
      state.knowledgeDirtyPaths.size > 0;
    const targetGen = state.knowledgeDirtyGen;
    const dirtySnapshot = useTargeted ? new Set(state.knowledgeDirtyPaths) : undefined;
    await syncPagesAsync(state, dirtySnapshot);
    if (state.knowledgeDirtyGen === targetGen) {
      state.pagesSyncedGen = targetGen;
    }
    return state.cachedPageSummary ?? rebuildPageSummary(state);
  })().finally(() => {
    if (state.inflightPageSummary === task) state.inflightPageSummary = undefined;
  });
  state.inflightPageSummary = task;
  return task;
}

export async function syncWorkspaceInputsAsync(
  root: string,
  opts: { readonly forceFullScan?: boolean } = {},
): Promise<{
  readonly state: WorkspaceRuntimeState;
  readonly changed: boolean;
  readonly targetGen: number;
  readonly fullScan: boolean;
  readonly dirtyBatch: ReadonlySet<string> | undefined;
}> {
  const state = getWorkspaceState(root);
  const now = performance.now();
  const ttlExpired = now - state.lastFullVerifyAt >= WATCH_FALLBACK_TTL_MS;
  const fullScan =
    Boolean(opts.forceFullScan) ||
    state.fullRescanNeeded ||
    !state.watcherAttached ||
    !state.watcherHealthy ||
    state.builtKnowledgeGen === 0 ||
    ttlExpired;

  if (!fullScan && state.builtKnowledgeGen === state.knowledgeDirtyGen) {
    return {
      state,
      changed: false,
      targetGen: state.knowledgeDirtyGen,
      fullScan: false,
      dirtyBatch: undefined,
    };
  }

  const targetGen = state.knowledgeDirtyGen;
  const dirtyBatch = fullScan ? undefined : new Set(state.knowledgeDirtyPaths);
  state.knowledgeDirtyPaths.clear();
  if (fullScan) state.fullRescanNeeded = false;

  const [pagesChanged, slicesChanged, diagramsChanged, handbookChanged] = await Promise.all([
    syncPagesAsync(state, dirtyBatch),
    syncSlicesAsync(state, dirtyBatch),
    syncDiagramsAsync(state, dirtyBatch),
    syncHandbookAsync(state, dirtyBatch),
  ]);

  if (fullScan) {
    state.lastFullVerifyAt = performance.now();
  }
  state.pagesSyncedGen = targetGen;
  return {
    state,
    changed: pagesChanged || slicesChanged || diagramsChanged || handbookChanged,
    targetGen,
    fullScan,
    dirtyBatch,
  };
}
