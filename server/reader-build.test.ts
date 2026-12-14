import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createServer, normalizePath } from "vite";
import { expect, it } from "vitest";
import { saveRawSnapshot } from "../scripts/wiki/raw";
import { wikiReaderPlugin } from "../scripts/wiki/reader-plugin";
import { handbookFixture, wikiFixture } from "../scripts/wiki/test-fixture";
import { createReaderStore } from "../src/content/wiki/reader-store";
import {
  readerGraphSchema,
  tier0SearchIndexSchema,
  tier1SearchShardSchema,
} from "../src/content/wiki/schema";
import { SEARCH_SHARD_COUNT, searchShardBucketHex } from "../src/content/wiki/tiered-index";
import { readReaderSnapshot } from "./snapshot";

it("the build reader and API expose the same knowledge revision, pages and content", async () => {
  const f = wikiFixture();
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    f.write("wiki/HANDBOOK.md", handbookFixture());
    const raw = saveRawSnapshot(join(f.root, "wiki"), "两份资料的原文依据。\n");
    const pageText = (id: string, body: string) =>
      `---\nid: ${id}\ntitle: 资料 ${id}\ntype: source\nsummary: 读者构建验收\nsources: [raw:${raw.slice(4)}#L1]\nevidence: I\nupdated: '2026-11-02'\n---\n${body}\n`;
    const bodies = new Map([
      ["a", "## 原有资料\n\n保留版本条件。"],
      ["b", "## 关联资料\n\n参见 [原有资料](a.md)。"],
    ]);
    for (const [id, body] of bodies) f.write(`wiki/sources/${id}.md`, pageText(id, body));
    server = await createServer({
      root: f.root,
      configFile: false,
      cacheDir: join(f.root, ".vite"),
      plugins: [wikiReaderPlugin()],
      server: { middlewareMode: true, watch: null, hmr: false },
      appType: "custom",
    });
    const reader = (await server.ssrLoadModule(
      `/@fs/${normalizePath(resolve("src/content/wiki/index.ts"))}`,
    )) as typeof import("../src/content/wiki/index");
    const snapshot = await readReaderSnapshot(f.root);
    expect(snapshot.skipped).toEqual([]);
    expect(snapshot.registry.pages.map((p) => p.id).sort()).toEqual([...bodies.keys()]);
    expect(reader.getReaderState()).toMatchObject({ revision: snapshot.revision, mode: "build" });
    expect(
      reader
        .listPages()
        .map((p) => p.id)
        .sort(),
    ).toEqual(snapshot.registry.pages.map((p) => p.id).sort());

    // Static build search must hit body-only keywords via the prebuilt search index without loading page chunks.
    const hits = await reader.retrieve("保留版本条件");
    expect(hits.map((h) => h.id)).toEqual(["a"]);
    expect(reader.getPage("a")).toBeUndefined();
    expect(reader.getPage("b")).toBeUndefined();

    // Lazy build imports must stay on their captured revision even after the live Wiki changes.
    f.write("wiki/sources/b.md", pageText("b", "后续发布的新正文。"));
    const live = await readReaderSnapshot(f.root);
    expect(live.revision).not.toBe(snapshot.revision);
    for (const page of snapshot.registry.pages) {
      await reader.ensurePage(page.id);
      expect(reader.getPage(page.id)).toEqual({
        fm: page,
        body: bodies.get(page.id),
        compiled: snapshot.pageTexts.find((p) => p.file === page.file)?.compiled,
      });
      expect(snapshot.pageTexts.find((p) => p.file === page.file)?.text).toBe(
        pageText(page.id, bodies.get(page.id)!),
      );
    }
    reader.installReaderSnapshot(live);
    expect(reader.getReaderState()).toMatchObject({ revision: live.revision, mode: "local" });
    expect(reader.getPage("b")?.body).toBe("后续发布的新正文。");
    expect((await reader.retrieve("后续发布的新正文")).map((h) => h.id)).toEqual(["b"]);
    expect(await reader.retrieve("参见")).toEqual([]);
  } finally {
    await server?.close();
    f.cleanup();
  }
});

it("isBuild virtual modules strip heavy manifest fields, omit redundant text, round-trip packedCompiled and emit wiki-graph JSON", async () => {
  const f = wikiFixture();
  try {
    f.write("wiki/HANDBOOK.md", handbookFixture());
    const raw = saveRawSnapshot(join(f.root, "wiki"), "公式与表格原文依据。\n");
    f.write(
      "wiki/concepts/base.md",
      [
        "---",
        "id: base",
        "title: 基础概念",
        "type: concept",
        "summary: 基础页摘要",
        `sources: [raw:${raw.slice(4)}#L1]`,
        `rawSources: [${raw}]`,
        "evidence: C",
        "updated: '2026-11-24'",
        "---",
        "## 基础公式 [C1]",
        "",
        "计算 $y = x^2 + \\sqrt{z}$，以及等宽块：",
        "",
        "```text",
        "形状 → [B, H]",
        "```",
        "",
      ].join("\n"),
    );
    f.write(
      "wiki/concepts/derived.md",
      [
        "---",
        "id: derived",
        "title: 派生概念",
        "type: concept",
        "summary: 派生页摘要",
        `sources: [raw:${raw.slice(4)}#L1]`,
        "relations:",
        "  - to: base",
        "    kind: builds-on",
        "    note: 派生概念依赖基础概念",
        "evidence: C",
        "updated: '2026-11-24'",
        "---",
        "## 派生说明 [C1]",
        "",
        "参见 [基础概念](base.md)。",
        "",
      ].join("\n"),
    );

    const plugin = wikiReaderPlugin();
    const outDir = join(f.root, "dist-test");
    const configResolved = plugin.configResolved as (cfg: unknown) => void;
    configResolved.call(plugin, {
      root: f.root,
      command: "build",
      build: { outDir: "dist-test" },
    });

    const resolveId = plugin.resolveId as (id: string) => string | undefined;
    const load = plugin.load as (id: string) => Promise<string | undefined>;

    const resolvedSnapshotId = resolveId.call(plugin, "virtual:wiki-reader-snapshot")!;
    const snapshotModuleCode = (await load.call(plugin, resolvedSnapshotId))!;
    expect(snapshotModuleCode).toContain("export const buildRevision=");
    expect(snapshotModuleCode).toContain("export const loadSearchTier0=");
    expect(snapshotModuleCode).toContain("export const loadSearchShard=");
    expect(snapshotModuleCode).toContain("export const loadWikiGraph=");

    const resolvedRoutesId = resolveId.call(plugin, "virtual:wiki-reader-routes")!;
    const routesModuleCode = (await load.call(plugin, resolvedRoutesId))!;
    expect(routesModuleCode).toContain("export const canonicalByRouteId =");
    expect(routesModuleCode).toContain("export const pagesWithSources =");
    expect(routesModuleCode).toContain("export const defaultEvidencePageId =");

    const manifestJsonMatch = /^export default (\{.*\});\n/.exec(snapshotModuleCode);
    expect(manifestJsonMatch).not.toBeNull();
    const manifest = JSON.parse(manifestJsonMatch![1]!) as {
      revision: string;
      registry: { pages: Record<string, unknown>[] };
    };

    const fullSnapshot = await readReaderSnapshot(f.root);
    expect(manifest.revision).toBe(fullSnapshot.revision);

    // 轻目录剥离四个重字段
    for (const lightPage of manifest.registry.pages) {
      expect(Object.hasOwn(lightPage, "sources")).toBe(false);
      expect(Object.hasOwn(lightPage, "rawSources")).toBe(false);
      expect(Object.hasOwn(lightPage, "relations")).toBe(false);
      expect(Object.hasOwn(lightPage, "backlinks")).toBe(false);
    }

    const decodeVirtualDefault = async (virtualId: string): Promise<Record<string, unknown>> => {
      const resolved = resolveId.call(plugin, virtualId)!;
      const code = (await load.call(plugin, resolved))!;
      const m = /^export default JSON\.parse\((".*")\);$/.exec(code);
      expect(m).not.toBeNull();
      return JSON.parse(JSON.parse(m![1]!) as string) as Record<string, unknown>;
    };

    const baseVirtual = await decodeVirtualDefault(`virtual:wiki-reader-page/${manifest.revision}/base`);
    expect(Object.hasOwn(baseVirtual, "text")).toBe(false);
    expect(Object.hasOwn(baseVirtual, "compiled")).toBe(false);
    expect(Array.isArray(baseVirtual.packedCompiled)).toBe(true);
    expect(baseVirtual.sources).toEqual([`raw:${raw.slice(4)}#L1`]);
    expect(baseVirtual.rawSources).toEqual([raw]);
    expect(baseVirtual.backlinks).toEqual([
      { from: "derived", kind: "enables", note: "派生概念依赖基础概念" },
    ]);

    const writeBundle = plugin.writeBundle as (opts: { dir?: string }) => Promise<void>;
    await writeBundle.call(plugin, { dir: outDir });

    // v2 tiered search artifacts: tier0 + 64 shards emitted, monolithic index-<rev>.json eliminated
    const legacyIndexPath = join(outDir, "wiki-search", `index-${manifest.revision}.json`);
    expect(existsSync(legacyIndexPath)).toBe(false);
    const tier0Path = join(outDir, "wiki-search", `tier0-${manifest.revision}.json`);
    expect(existsSync(tier0Path)).toBe(true);
    const tier0Data = tier0SearchIndexSchema.parse(JSON.parse(readFileSync(tier0Path, "utf8")));
    expect(tier0Data.revision).toBe(manifest.revision);
    for (let b = 0; b < SEARCH_SHARD_COUNT; b++) {
      const hex = searchShardBucketHex(b);
      const shardPath = join(outDir, "wiki-search", `shard-${hex}-${manifest.revision}.json`);
      expect(existsSync(shardPath), shardPath).toBe(true);
      const shardData = tier1SearchShardSchema.parse(JSON.parse(readFileSync(shardPath, "utf8")));
      expect(shardData.bucket).toBe(b);
      expect(shardData.revision).toBe(manifest.revision);
    }

    const graphPath = join(outDir, "wiki-graph", `graph-${manifest.revision}.json`);
    const graphData = readerGraphSchema.parse(JSON.parse(readFileSync(graphPath, "utf8")));
    expect(graphData).toEqual({
      revision: manifest.revision,
      edges: [{ from: "derived", to: "base", kind: "builds-on", note: "派生概念依赖基础概念" }],
    });

    // 通过 createReaderStore 验证单页往返解码与权威重字段合并与服务端完整快照 100% 等价
    const store = createReaderStore(
      manifest,
      (id) => decodeVirtualDefault(`virtual:wiki-reader-page/${manifest.revision}/${id}`),
      undefined,
      undefined,
      async () => graphData,
    );
    expect(await store.ensureWikiGraph()).toEqual(graphData);
    for (const fullPage of fullSnapshot.registry.pages) {
      await store.ensurePage(fullPage.id);
      const loaded = store.getPage(fullPage.id)!;
      expect(loaded.body).toBe("");
      expect(loaded.fm).toEqual(fullPage);
      expect(loaded.compiled).toEqual(fullSnapshot.pageTexts.find((p) => p.file === fullPage.file)?.compiled);
    }
  } finally {
    f.cleanup();
  }
});
