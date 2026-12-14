import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import * as incrementalCache from "../scripts/lab/incrementalCache";
import { saveRawSnapshot } from "../scripts/wiki/raw";
import { handbookFixture, wikiFixture } from "../scripts/wiki/test-fixture";
import { atomicTextAsync, digest } from "../scripts/wiki/workflow";
import { readKnowledgeSnapshot, readReaderSnapshot } from "./snapshot";
import { readStatusAsync } from "./status";
import {
  attachWorkspaceWatcher,
  checkNoPublishingReviewAsync,
  clearWorkspaceCache,
  getWorkspaceState,
  markWorkspaceDirty,
  syncPagesAsync,
} from "./workspace-cache";

const fixtures: ReturnType<typeof wikiFixture>[] = [];
afterEach(() => {
  for (const f of fixtures.splice(0)) {
    clearWorkspaceCache(f.root);
    f.cleanup();
  }
});
const setup = () => {
  const f = wikiFixture();
  fixtures.push(f);
  f.write("wiki/HANDBOOK.md", handbookFixture());
  const raw = saveRawSnapshot(join(f.root, "wiki"), "固定原文\n");
  f.write(
    "wiki/sources/a.md",
    `---\nid: a\ntitle: A\ntype: source\nsummary: 快照测试\nsources: [raw:${raw.slice(4)}#L1]\nevidence: I\nupdated: '2026-11-10'\n---\n## 标题\n\n原始正文。\n`,
  );
  return { ...f, raw };
};
function fresh(root: string) {
  const url = pathToFileURL(join(process.cwd(), "server/snapshot.ts")).href;
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        "--input-type=module",
        "-e",
        `import {readKnowledgeSnapshot} from ${JSON.stringify(url)}; const s=await readKnowledgeSnapshot(process.cwd()); console.log(JSON.stringify({revision:s.revision, text:s.pageTexts[0]?.text, compiled:s.compiledPages[s.pageTexts[0]?.file], index:s.index.exact instanceof Map}));`,
      ],
      { cwd: root, windowsHide: true, encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"] },
    ),
  );
}
it("a fresh process shares the compiled snapshot and still observes changed, added and removed pages", async () => {
  const f = setup();
  const first = await readKnowledgeSnapshot(f.root);
  expect(existsSync(join(f.root, "tools/wiki-runtime/reader-snapshot.bin"))).toBe(true);
  expect(fresh(f.root)).toMatchObject({ revision: first.revision, compiled: { type: "root" }, index: true });
  const path = join(f.root, "wiki/sources/a.md");
  const original = readFileSync(path, "utf8");
  const originalTime = statSync(path).mtime;
  writeFileSync(path, original.replace("原始正文", "修改正文"));
  utimesSync(path, originalTime, originalTime);
  const changed = fresh(f.root);
  expect(changed.revision).not.toBe(first.revision);
  expect(changed.text).toContain("修改正文");
  expect(JSON.stringify(changed.compiled)).toContain("修改正文");
  f.write("wiki/sources/b.md", original.replace("id: a", "id: b"));
  const added = fresh(f.root);
  expect(added.revision).not.toBe(changed.revision);
  rmSync(join(f.root, "wiki/sources/b.md"));
  expect(fresh(f.root).revision).toBe(changed.revision);
});
it("a corrupt shared cache is rebuilt, while altered raw evidence is still rejected", async () => {
  const f = setup();
  const snapshot = await readKnowledgeSnapshot(f.root);
  writeFileSync(join(f.root, "tools/wiki-runtime/reader-snapshot.bin"), "broken cache");
  expect(fresh(f.root).revision).toBe(snapshot.revision);
  writeFileSync(join(f.root, "wiki", f.raw), "被改原文\n");
  expect(() => fresh(f.root)).toThrow();
});
it("a shared reader cache containing skipped pages cannot become a valid chat snapshot", async () => {
  const f = setup();
  f.write("wiki/sources/b.md", "---\nid: b\ntitle: 未写完\n---\n临时草稿");
  expect((await readReaderSnapshot(f.root)).skipped).toHaveLength(1);
  expect(() => fresh(f.root)).toThrow();
});

it("singleflight async builds deduplicate concurrent callers and observe Windows atomic renames under watcher", async () => {
  const f = setup();
  const detach = attachWorkspaceWatcher(f.root);
  try {
    const [k1, k2, r1] = await Promise.all([
      readKnowledgeSnapshot(f.root),
      readKnowledgeSnapshot(f.root),
      readReaderSnapshot(f.root),
    ]);
    expect(k2).toBe(k1);
    expect(r1.revision).toBe(k1.revision);

    const target = join(f.root, "wiki/sources/a.md");
    const updated = readFileSync(target, "utf8").replace("原始正文", "原子替换后的正文");
    await atomicTextAsync(target, updated);
    // Allow OS watcher delivery on Windows before reading under watcher TTL
    await new Promise((r) => setTimeout(r, 60));
    const afterRename = await readKnowledgeSnapshot(f.root);
    expect(afterRename.revision).not.toBe(k1.revision);
    expect(afterRename.pageTexts[0]?.text).toContain("原子替换后的正文");
  } finally {
    detach();
  }
});

it("does not return stale snapshot after readStatusAsync refreshes shared page maps", async () => {
  const f = setup();
  const first = await readKnowledgeSnapshot(f.root);
  expect(first.pageTexts[0]?.text).toContain("原始正文");

  const path = join(f.root, "wiki/sources/a.md");
  writeFileSync(path, readFileSync(path, "utf8").replace("原始正文", "状态刷新后的新正文"));

  // readStatusAsync updates shared WorkspaceRuntimeState.pagesByFile before snapshot runs.
  const status = await readStatusAsync(f.root);
  expect(status.pages.sources).toBe(1);

  const second = await readKnowledgeSnapshot(f.root);
  expect(second.revision).not.toBe(first.revision);
  expect(second.pageTexts[0]?.text).toContain("状态刷新后的新正文");
});

it("verifies assembled input stamps before persisting so a mid-assembly edit never poisons reader-snapshot.bin", async () => {
  const f = setup();
  const path = join(f.root, "wiki/sources/a.md");
  const realCompile = incrementalCache.compilePagesIncrementallyAsync;
  let injected = false;
  const spy = vi
    .spyOn(incrementalCache, "compilePagesIncrementallyAsync")
    .mockImplementation(async (...args) => {
      if (!injected) {
        injected = true;
        writeFileSync(path, readFileSync(path, "utf8").replace("原始正文", "编译中途并发写入正文"));
      }
      return realCompile(...args);
    });
  try {
    const snap = await readKnowledgeSnapshot(f.root);
    expect(injected).toBe(true);
    expect(snap.pageTexts[0]?.text).toContain("编译中途并发写入正文");
    expect(JSON.stringify(snap.compiledPages["sources/a.md"])).toContain("编译中途并发写入正文");
    const cold = fresh(f.root);
    expect(cold.revision).toBe(snap.revision);
    expect(cold.text).toContain("编译中途并发写入正文");
    expect(JSON.stringify(cold.compiled)).toContain("编译中途并发写入正文");
  } finally {
    spy.mockRestore();
  }
});

it("rejects stale incremental-cache.bin AST on cold boot when compileKeys do not match reader-snapshot.bin", async () => {
  const f = setup();
  await readKnowledgeSnapshot(f.root);
  const incPath = join(f.root, "tools/wiki-runtime/incremental-cache.bin");
  const staleIncrementalBytes = readFileSync(incPath);

  const pagePath = join(f.root, "wiki/sources/a.md");
  writeFileSync(pagePath, readFileSync(pagePath, "utf8").replace("原始正文", "新版正文内容"));
  const updated = await readKnowledgeSnapshot(f.root);
  expect(updated.pageTexts[0]?.text).toContain("新版正文内容");

  // Simulate persistIncrementalCacheAsync failing while persistSnapshotAsync succeeded.
  writeFileSync(incPath, staleIncrementalBytes);

  const cold = fresh(f.root);
  expect(cold.revision).toBe(updated.revision);
  expect(cold.text).toContain("新版正文内容");
  expect(JSON.stringify(cold.compiled)).toContain("新版正文内容");
  expect(JSON.stringify(cold.compiled)).not.toContain("原始正文");
});

it("collects and validates raw references added only by version slices", async () => {
  const f = setup();
  const sliceRaw = saveRawSnapshot(join(f.root, "wiki"), "切片新增原文\n");
  f.write(
    "wiki/slices/a.yaml",
    [
      "pageId: a",
      "baseline: releases/v0.30.0",
      "versions: [releases/v0.30.0, main]",
      "matrix: []",
      "notes: 切片引用 [I1]",
      `sources: [raw:${sliceRaw.slice(4)}#L1]`,
    ].join("\n"),
  );
  const snap = await readKnowledgeSnapshot(f.root);
  expect(snap.files.some((entry) => entry.file === sliceRaw)).toBe(true);

  // Tampering with slice-added raw snapshot must be caught and rejected.
  writeFileSync(join(f.root, "wiki", sliceRaw), "被篡改切片原文\n");
  await expect(readKnowledgeSnapshot(f.root)).rejects.toThrow(/raw 快照 hash 不符/);
});

it("fails closed on symlinked review manifests, avoids unhandled rejections in multi-dir page scan, and drops statusDirtyPaths", async () => {
  const f = setup();
  const state = getWorkspaceState(f.root);
  expect("statusDirtyPaths" in state).toBe(false);
  const beforeStatusGen = state.statusDirtyGen;
  markWorkspaceDirty(f.root, ["_jobs/budget/usage.json"]);
  expect(state.statusDirtyGen).toBe(beforeStatusGen + 1);

  const reviewsDir = join(f.root, "wiki/_jobs/reviews");
  const targetDir = join(f.root, "wiki/_jobs/symlink-target");
  mkdirSync(reviewsDir, { recursive: true });
  mkdirSync(targetDir, { recursive: true });
  const linkType = process.platform === "win32" ? "junction" : "dir";
  symlinkSync(targetDir, join(reviewsDir, `${"a".repeat(64)}.json`), linkType);
  await expect(checkNoPublishingReviewAsync(f.root)).rejects.toThrow(/符号链接/);

  // Multi-dir full scan rejects cleanly without unhandled rejections when a later dir contains a symlinked .md.
  const paramsDir = join(f.root, "wiki/params");
  mkdirSync(paramsDir, { recursive: true });
  symlinkSync(targetDir, join(paramsDir, "evil.md"), linkType);
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    await expect(syncPagesAsync(getWorkspaceState(f.root))).rejects.toThrow(/符号链接/);
    await new Promise((r) => setTimeout(r, 30));
    expect(unhandled).toHaveLength(0);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

it("bumps workspaceContentVersion on partial scan mutation before rejection and re-checks publishing reviews before persisting", async () => {
  const f = setup();
  const first = await readKnowledgeSnapshot(f.root);
  expect(first.pageTexts[0]?.text).toContain("原始正文");

  // Mutate a.md and inject a non-file directory `bad.md` so parallel syncPagesAsync mutates a.md and rejects on bad.md.
  const pagePath = join(f.root, "wiki/sources/a.md");
  writeFileSync(pagePath, readFileSync(pagePath, "utf8").replace("原始正文", "部分扫描写入的新正文"));
  const badPath = join(f.root, "wiki/sources/z-bad.md");
  mkdirSync(badPath, { recursive: true });
  await expect(readKnowledgeSnapshot(f.root)).rejects.toThrow();

  // Remove the bad directory; retry must observe the already-cached mutated a.md instead of stale `first`.
  rmSync(badPath, { recursive: true, force: true });
  const recovered = await readKnowledgeSnapshot(f.root);
  expect(recovered.revision).not.toBe(first.revision);
  expect(recovered.pageTexts[0]?.text).toContain("部分扫描写入的新正文");

  // Simulate a `publishing` review appearing mid-assembly: snapshot must refuse to persist or return.
  const realCompile = incrementalCache.compilePagesIncrementallyAsync;
  writeFileSync(pagePath, readFileSync(pagePath, "utf8").replace("部分扫描写入的新正文", "发布中正文"));
  const payload = {
    base: {},
    writes: [],
    decision: { promoted: [], merged: [], rejected: [], contradictions: [] },
    repoRoots: {},
  };
  const reviewId = digest(JSON.stringify(payload));
  const reviewPath = join(f.root, `wiki/_jobs/reviews/${reviewId}.json`);
  const spy = vi
    .spyOn(incrementalCache, "compilePagesIncrementallyAsync")
    .mockImplementationOnce(async (...args) => {
      mkdirSync(join(f.root, "wiki/_jobs/reviews"), { recursive: true });
      writeFileSync(reviewPath, JSON.stringify({ id: reviewId, state: "publishing", payload }));
      return realCompile(...args);
    });
  try {
    await expect(readKnowledgeSnapshot(f.root)).rejects.toThrow(/发布尚未恢复/);
  } finally {
    spy.mockRestore();
  }
});

it("reuses disk-hydrated snapshots on subsequent clean reads without triggering a full workspace rebuild", async () => {
  const f = setup();
  const warm = await readKnowledgeSnapshot(f.root);
  const snapshotUrl = pathToFileURL(join(process.cwd(), "server/snapshot.ts")).href;
  const wsUrl = pathToFileURL(join(process.cwd(), "server/workspace-cache.ts")).href;

  const out = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        "--input-type=module",
        "-e",
        [
          `import { readKnowledgeSnapshot } from ${JSON.stringify(snapshotUrl)};`,
          `import { attachWorkspaceWatcher, clearWorkspaceCache } from ${JSON.stringify(wsUrl)};`,
          `attachWorkspaceWatcher(process.cwd());`,
          `const s1 = await readKnowledgeSnapshot(process.cwd());`,
          `const s2 = await readKnowledgeSnapshot(process.cwd());`,
          `const s3 = await readKnowledgeSnapshot(process.cwd());`,
          `clearWorkspaceCache(process.cwd());`,
          `console.log(JSON.stringify({ r1: s1.revision, r2: s2.revision, r3: s3.revision, same2: s1 === s2, same3: s2 === s3 }));`,
        ].join(" "),
      ],
      {
        cwd: f.root,
        windowsHide: true,
        encoding: "utf8",
        timeout: 20_000,
        stdio: ["ignore", "pipe", "pipe"],
      },
    ),
  ) as { r1: string; r2: string; r3: string; same2: boolean; same3: boolean };

  expect(out).toEqual({
    r1: warm.revision,
    r2: warm.revision,
    r3: warm.revision,
    same2: true,
    same3: true,
  });

  // Status-only workspace scan after disk hydration + page edit must still trigger full input sync (no missing HANDBOOK.md)
  const statusUrl = pathToFileURL(join(process.cwd(), "server/status.ts")).href;
  const pagePath = join(f.root, "wiki/sources/a.md");
  const statusThenEdit = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        "--input-type=module",
        "-e",
        [
          `import { writeFileSync, readFileSync } from "node:fs";`,
          `import { readKnowledgeSnapshot } from ${JSON.stringify(snapshotUrl)};`,
          `import { readStatusAsync } from ${JSON.stringify(statusUrl)};`,
          `import { attachWorkspaceWatcher, clearWorkspaceCache, markWorkspaceDirty } from ${JSON.stringify(wsUrl)};`,
          `attachWorkspaceWatcher(process.cwd());`,
          `const s1 = await readKnowledgeSnapshot(process.cwd());`,
          `await readStatusAsync(process.cwd());`,
          `const p = ${JSON.stringify(pagePath)};`,
          `writeFileSync(p, readFileSync(p, "utf8").replace("原始正文", "编辑后正文"));`,
          `markWorkspaceDirty(process.cwd(), "sources/a.md");`,
          `const s2 = await readKnowledgeSnapshot(process.cwd());`,
          `clearWorkspaceCache(process.cwd());`,
          `console.log(JSON.stringify({ r1: s1.revision, r2: s2.revision, changed: s1.revision !== s2.revision }));`,
        ].join(" "),
      ],
      {
        cwd: f.root,
        windowsHide: true,
        encoding: "utf8",
        timeout: 20_000,
        stdio: ["ignore", "pipe", "pipe"],
      },
    ),
  ) as { r1: string; r2: string; changed: boolean };
  expect(statusThenEdit.changed).toBe(true);
});
