import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildReaderVirtualArtifacts } from "./reader-plugin";
import { handbookFixture } from "./test-fixture";
import {
  computeReaderVirtualCacheKey,
  getOrCompileRawHastPages,
  readPrewarmedReaderCache,
  VITEST_READER_CACHE_REL,
  VITEST_READER_CACHE_VERSION,
  writePrewarmedReaderCache,
} from "./vitest-reader-cache";

const tempRoots: string[] = [];

function makeMiniWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "vitest-reader-cache-"));
  tempRoots.push(root);
  mkdirSync(join(root, "wiki/concepts"), { recursive: true });
  mkdirSync(join(root, "wiki/slices"), { recursive: true });
  mkdirSync(join(root, "wiki/diagrams"), { recursive: true });
  mkdirSync(join(root, "wiki/seeds"), { recursive: true });
  mkdirSync(join(root, "scripts/wiki"), { recursive: true });
  mkdirSync(join(root, "src/content/wiki"), { recursive: true });
  writeFileSync(join(root, "wiki/HANDBOOK.md"), handbookFixture(), "utf8");
  writeFileSync(join(root, "wiki/versions.json"), '{"activeWindow":["releases/v0.34.0","main"]}\n', "utf8");
  writeFileSync(
    join(root, "wiki/concepts/alpha.md"),
    [
      "---",
      "id: alpha",
      "title: Alpha",
      "type: concept",
      "summary: Alpha summary",
      "sources: [https://example.com/a]",
      "evidence: S",
      "updated: '2026-12-27'",
      "---",
      "## 正文",
      "",
      "初始内容。",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(join(root, "wiki/slices/alpha.yaml"), "pageId: alpha\nbaseline: releases/v0.34.0\n", "utf8");
  writeFileSync(
    join(root, "wiki/diagrams/demo.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>\n',
    "utf8",
  );
  writeFileSync(join(root, "wiki/seeds/vllm.yaml"), "repos: {}\nfeatures: []\n", "utf8");
  writeFileSync(join(root, "package.json"), '{"name":"mini"}\n', "utf8");
  writeFileSync(join(root, "scripts/wiki/compile-markdown.ts"), "// v1\n", "utf8");
  return root;
}

afterEach(() => {
  for (const dir of tempRoots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("vitest-reader-cache content-hash invalidation & corruption safety", () => {
  it("invalidates cache key on 1-byte edits to wiki page (even preserving mtime), slice, diagram, versions.json, seeds, or producer code", async () => {
    const root = makeMiniWorkspace();
    const k0 = await computeReaderVirtualCacheKey(root);

    // 1. 1-byte edit to markdown with preserved mtime (utimesSync) MUST still invalidate!
    const pagePath = join(root, "wiki/concepts/alpha.md");
    const fixedTime = new Date(2026, 0, 1, 0, 0, 0);
    utimesSync(pagePath, fixedTime, fixedTime);
    const kBeforeMtime = await computeReaderVirtualCacheKey(root);
    writeFileSync(
      pagePath,
      `${await import("node:fs").then((m) => m.readFileSync(pagePath, "utf8"))} `,
      "utf8",
    );
    utimesSync(pagePath, fixedTime, fixedTime);
    const kAfterPage = await computeReaderVirtualCacheKey(root);
    expect(kAfterPage).not.toBe(kBeforeMtime);

    // 2. versions.json edit invalidates
    writeFileSync(join(root, "wiki/versions.json"), '{"activeWindow":["releases/v0.34.1","main"]}\n', "utf8");
    const kAfterVersions = await computeReaderVirtualCacheKey(root);
    expect(kAfterVersions).not.toBe(kAfterPage);

    // 3. slice edit invalidates
    writeFileSync(join(root, "wiki/slices/alpha.yaml"), "pageId: alpha\nbaseline: main\n", "utf8");
    const kAfterSlice = await computeReaderVirtualCacheKey(root);
    expect(kAfterSlice).not.toBe(kAfterVersions);

    // 4. diagram edit invalidates
    writeFileSync(
      join(root, "wiki/diagrams/demo.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"/>\n',
      "utf8",
    );
    const kAfterDiag = await computeReaderVirtualCacheKey(root);
    expect(kAfterDiag).not.toBe(kAfterSlice);

    // 5. seeds edit invalidates
    writeFileSync(join(root, "wiki/seeds/vllm.yaml"), "repos: {}\nfeatures: [] # changed\n", "utf8");
    const kAfterSeeds = await computeReaderVirtualCacheKey(root);
    expect(kAfterSeeds).not.toBe(kAfterDiag);

    // 6. producer source edit invalidates
    writeFileSync(join(root, "scripts/wiki/compile-markdown.ts"), "// v2\n", "utf8");
    const kAfterProducer = await computeReaderVirtualCacheKey(root);
    expect(kAfterProducer).not.toBe(kAfterSeeds);
    expect(kAfterProducer).not.toBe(k0);
  });

  it("round-trips prewarmed virtual artifacts, rejects mismatched keys & corrupt bytes, and caches raw HAST separately", async () => {
    const root = makeMiniWorkspace();
    // Remove minimal invalid slice so buildReaderVirtualArtifacts produces a clean snapshot
    rmSync(join(root, "wiki/slices/alpha.yaml"));
    const key = await computeReaderVirtualCacheKey(root);
    const built = await buildReaderVirtualArtifacts(root, {
      isBuild: false,
      snapshotOpts: { persistCache: false, bypassDiskCache: true },
    });
    expect(existsSync(join(root, "tools/wiki-runtime/reader-snapshot.bin"))).toBe(false);
    expect(existsSync(join(root, "tools/wiki-runtime/incremental-cache.bin"))).toBe(false);

    await writePrewarmedReaderCache(root, {
      version: VITEST_READER_CACHE_VERSION,
      cacheKey: key,
      root,
      revision: built.revision,
      snapshotModuleCode: built.snapshotModuleCode,
      routesModuleCode: built.routesModuleCode,
      homeDirectoryMetaCode: built.homeDirectoryMetaCode,
      constellationLayoutCode: built.constellationLayoutCode,
      pages: built.pages,
      diagrams: built.diagrams,
      searchIndex: built.searchIndex,
      searchIndexJson: built.searchIndexJson,
      tier0Module: built.tier0Module,
      tier0Json: built.tier0Json,
      shardModules: built.shardModules,
      shardJsons: built.shardJsons,
      graph: built.graph,
      graphJson: built.graphJson,
      lockedEvidence: built.lockedEvidence,
    });

    const hit = await readPrewarmedReaderCache(root, key);
    expect(hit?.revision).toBe(built.revision);
    expect(hit?.snapshotModuleCode).toBe(built.snapshotModuleCode);
    expect(hit?.routesModuleCode).toBe(built.routesModuleCode);
    expect(hit?.homeDirectoryMetaCode).toBe(built.homeDirectoryMetaCode);
    expect(hit?.constellationLayoutCode).toBe(built.constellationLayoutCode);
    expect(await readPrewarmedReaderCache(root, "wrong-key")).toBeUndefined();

    // Corrupt header/bytes must fail closed cleanly
    writeFileSync(join(root, VITEST_READER_CACHE_REL), "corrupt-v8-bytes");
    expect(await readPrewarmedReaderCache(root, key)).toBeUndefined();

    // Raw un-sliced HAST cache hits on identical body and recompiles on 1-char edit
    const first = getOrCompileRawHastPages(root, [{ file: "concepts/alpha.md", rawBody: "## A\n\nhello" }]);
    expect(first.hits).toBe(0);
    expect(first.misses).toBe(1);
    const second = getOrCompileRawHastPages(root, [{ file: "concepts/alpha.md", rawBody: "## A\n\nhello" }]);
    expect(second.hits).toBe(1);
    expect(second.misses).toBe(0);
    expect(second.compiledByFile.get("concepts/alpha.md")).toEqual(
      first.compiledByFile.get("concepts/alpha.md"),
    );
    const edited = getOrCompileRawHastPages(root, [{ file: "concepts/alpha.md", rawBody: "## A\n\nworld" }]);
    expect(edited.hits).toBe(0);
    expect(edited.misses).toBe(1);
  });
});
