import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  readKnowledgeSnapshot,
  readLockedEvidenceSnapshot,
  readReaderSnapshot,
  readReaderSnapshotWithEvidenceLock,
} from "../../server/snapshot";
import { buildMcpPackage } from "../build-mcp-package";
import { checkContent } from "../check-content";
import { buildLabDagNodes, collectLabStatus, LAB_COMMAND_TARGETS, parseLabCliArgs, runPnpm } from "../lab";
import { createCachedAgentWikiLoader, readLiveAgentPagesFromDisk } from "../wiki/agent-access";
import { buildRegistry, renderIndex } from "../wiki/build";
import { diagramSpecSchema, renderDiagram } from "../wiki/diagrams";
import { loadPages } from "../wiki/pages";
import { saveRawSnapshot } from "../wiki/raw";
import { wikiReaderPlugin } from "../wiki/reader-plugin";
import { handbookFixture, wikiFixture } from "../wiki/test-fixture";
import { inspectWorkflowLock, WorkflowStore } from "../wiki/workflow";
import { executeDag, resolveDagOrder } from "./dag";
import {
  clearIncrementalMemoryCache,
  compilePagesIncrementally,
  getLastIncrementalCacheStats,
} from "./incrementalCache";

const fixtures: ReturnType<typeof wikiFixture>[] = [];
afterEach(() => {
  for (const f of fixtures.splice(0)) {
    clearIncrementalMemoryCache(f.root);
    f.cleanup();
  }
  vi.restoreAllMocks();
});

function createBasicWikiFixture() {
  const f = wikiFixture();
  fixtures.push(f);
  f.write("wiki/HANDBOOK.md", handbookFixture());
  const raw = saveRawSnapshot(join(f.root, "wiki"), "实证原文行一。\n实证原文行二。\n");
  const source = `raw:${raw.slice(4)}#L1`;
  const makePage = (id: string, title: string, body: string) =>
    [
      "---",
      `id: ${id}`,
      `title: ${title}`,
      "type: concept",
      `summary: ${title}摘要`,
      `sources: [${source}]`,
      "evidence: C",
      "updated: '2026-12-08'",
      "---",
      body,
      "",
    ].join("\n");
  return { f, raw, source, makePage };
}

describe("Campaign 3: Lock-Free Reads & Dead-PID Lock Self-Healing", () => {
  it("all read snapshot APIs stay 100% lock-free even when workflow.lock is held", async () => {
    const { f, makePage } = createBasicWikiFixture();
    f.write("wiki/concepts/alpha.md", makePage("alpha", "Alpha 概念", "## 概要\n\n无锁读取正文。"));
    // Place an active writer lock owned by the current live PID
    const lockPath = join(f.root, "tools/wiki-runtime/workflow.lock");
    f.write(
      "tools/wiki-runtime/workflow.lock",
      JSON.stringify({ pid: process.pid, at: new Date().toISOString() }),
    );

    expect(inspectWorkflowLock(f.root)).toMatchObject({ state: "held-live", pid: process.pid });

    const knowledge = await readKnowledgeSnapshot(f.root);
    const reader = await readReaderSnapshot(f.root);
    const evidence = await readLockedEvidenceSnapshot(f.root);
    const combined = await readReaderSnapshotWithEvidenceLock(f.root);

    expect(knowledge.registry.pages).toHaveLength(1);
    expect(reader.revision).toBe(knowledge.revision);
    expect(evidence.revision).toBe(knowledge.revision);
    expect(combined.reader.revision).toBe(knowledge.revision);
    // Reader plane must never delete or mutate an active writer's lock
    expect(existsSync(lockPath)).toBe(true);
  });

  it("writer locked() auto-reclaims a complete lock abandoned by a dead PID", async () => {
    const { f } = createBasicWikiFixture();
    const deadPid = 99999999;
    f.write(
      "tools/wiki-runtime/workflow.lock",
      JSON.stringify({ pid: deadPid, at: "2026-12-07T00:00:00.000Z" }),
    );
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new WorkflowStore(f.root, { isAlive: (pid) => pid !== deadPid });
    expect(inspectWorkflowLock(f.root, (pid) => pid !== deadPid)).toMatchObject({
      state: "stale-dead-pid",
      pid: deadPid,
    });

    const result = await store.locked(() => "reclaimed-ok");
    expect(result).toBe("reclaimed-ok");
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(existsSync(join(f.root, "tools/wiki-runtime/workflow.lock"))).toBe(false);
  });
});

describe("Campaign 3: Per-Entry Incremental Cache & Shared SVG Deduplication", () => {
  it("recompiles only the 1 modified page out of N pages on single-article edit", async () => {
    const { f, makePage } = createBasicWikiFixture();
    f.write("wiki/concepts/p1.md", makePage("p1", "第一页", "## 一\n\n第一页内容。"));
    f.write("wiki/concepts/p2.md", makePage("p2", "第二页", "## 二\n\n第二页内容。"));
    f.write("wiki/concepts/p3.md", makePage("p3", "第三页", "## 三\n\n第三页内容。"));

    // Cold compile: 0 hits, 3 misses
    await readReaderSnapshot(f.root);
    const first = getLastIncrementalCacheStats(f.root);
    expect(first).toBeDefined();
    expect(first?.hits).toBe(0);
    expect(first?.misses).toBe(3);

    // Edit ONLY p2.md (bump mtime slightly to guarantee stamp invalidation)
    const p2Path = join(f.root, "wiki/concepts/p2.md");
    const updatedText = readFileSync(p2Path, "utf8").replace("第二页内容", "第二页新内容");
    writeFileSync(p2Path, updatedText);
    const future = new Date(Date.now() + 2000);
    utimesSync(p2Path, future, future);

    // Clear disk snapshot cache check naturally via stamp change, keeping incremental-cache.bin
    await readReaderSnapshot(f.root);
    const second = getLastIncrementalCacheStats(f.root);
    expect(second).toBeDefined();
    expect(second?.hits).toBe(2);
    expect(second?.misses).toBe(1);
    expect(second?.recompiledFiles).toEqual(["concepts/p2.md"]);

    // Direct unit check on compilePagesIncrementally with mocked compiler spy
    const compileSpy = vi.fn((body: string) => ({
      type: "root" as const,
      children: [{ type: "text" as const, value: body }],
    }));
    const resA = compilePagesIncrementally(
      f.root,
      "impl-v1",
      [
        { file: "a.md", body: "AAA" },
        { file: "b.md", body: "BBB" },
      ],
      compileSpy,
    );
    expect(resA.stats.misses).toBe(2);
    expect(compileSpy).toHaveBeenCalledTimes(2);

    const resB = compilePagesIncrementally(
      f.root,
      "impl-v1",
      [
        { file: "a.md", body: "AAA" },
        { file: "b.md", body: "BBB-MOD" },
      ],
      compileSpy,
    );
    expect(resB.stats.hits).toBe(1);
    expect(resB.stats.misses).toBe(1);
    expect(resB.stats.recompiledFiles).toEqual(["b.md"]);
    expect(compileSpy).toHaveBeenCalledTimes(3);
  });

  it("deduplicates shared SVG diagrams into virtual:wiki-reader-diagram modules and avoids double-JSON on index/graph", async () => {
    const { f, makePage } = createBasicWikiFixture();
    const sharedSpec = [
      "layout: scene",
      "id: shared-fig",
      "caption: 共享图",
      "size: [240, 80]",
      "boxes:",
      '  - { at: [20, 20], size: [200, 40], title: "共享节点", tone: neutral }',
      "",
    ].join("\n");
    const uniqueSpec = [
      "layout: scene",
      "id: only-a",
      "caption: 独占图",
      "size: [200, 60]",
      "boxes:",
      '  - { at: [10, 10], size: [180, 40], title: "独占节点", tone: token }',
      "",
    ].join("\n");
    const sharedSvg = renderDiagram(diagramSpecSchema.parse(parseYaml(sharedSpec)));
    const uniqueSvg = renderDiagram(diagramSpecSchema.parse(parseYaml(uniqueSpec)));
    f.write("wiki/diagrams/shared-fig.yaml", sharedSpec);
    f.write("wiki/diagrams/shared-fig.svg", sharedSvg);
    f.write("wiki/diagrams/only-a.yaml", uniqueSpec);
    f.write("wiki/diagrams/only-a.svg", uniqueSvg);

    f.write(
      "wiki/concepts/page-a.md",
      makePage(
        "page-a",
        "页面 A",
        "```wiki-diagram\nfile: shared-fig\n```\n\n```wiki-diagram\nfile: only-a\n```\n",
      ),
    );
    f.write(
      "wiki/concepts/page-b.md",
      makePage("page-b", "页面 B", "```wiki-diagram\nfile: shared-fig\n```\n"),
    );

    const plugin = wikiReaderPlugin();
    (plugin.configResolved as (cfg: unknown) => void).call(plugin, {
      root: f.root,
      command: "dev",
      build: { outDir: "dist" },
    });
    const resolveId = plugin.resolveId as (id: string) => string | undefined;
    const load = plugin.load as (id: string) => Promise<string | undefined>;

    const snapCode = (await load.call(plugin, resolveId.call(plugin, "virtual:wiki-reader-snapshot")!))!;
    const rev = /^export default (\{.*\});\n/.exec(snapCode)?.[1];
    expect(rev).toBeTruthy();
    const manifest = JSON.parse(rev!) as { revision: string };

    // Shared SVG exists as its own virtual module without double-JSON
    const sharedModId = resolveId.call(
      plugin,
      `virtual:wiki-reader-diagram/${manifest.revision}/shared-fig`,
    )!;
    expect(sharedModId).toBeTruthy();
    const sharedModCode = (await load.call(plugin, sharedModId))!;
    expect(sharedModCode).toBe(`export default ${JSON.stringify(sharedSvg)};`);

    // Both pages import shared-fig instead of duplicating the SVG markup
    const pageACode = (await load.call(
      plugin,
      resolveId.call(plugin, `virtual:wiki-reader-page/${manifest.revision}/page-a`)!,
    ))!;
    const pageBCode = (await load.call(
      plugin,
      resolveId.call(plugin, `virtual:wiki-reader-page/${manifest.revision}/page-b`)!,
    ))!;
    expect(pageACode).toContain(`virtual:wiki-reader-diagram/${manifest.revision}/shared-fig`);
    expect(pageBCode).toContain(`virtual:wiki-reader-diagram/${manifest.revision}/shared-fig`);
    expect(pageACode).not.toContain("<title>共享图</title>");
    expect(pageBCode).not.toContain("<title>共享图</title>");
    expect(pageACode).toContain("<title>独占图</title>");

    // Index & Graph virtual modules emit direct JSON objects (no JSON.parse double-serialization)
    const indexCode = (await load.call(
      plugin,
      resolveId.call(plugin, `virtual:wiki-reader-index/${manifest.revision}`)!,
    ))!;
    const graphCode = (await load.call(
      plugin,
      resolveId.call(plugin, `virtual:wiki-reader-graph/${manifest.revision}`)!,
    ))!;
    expect(indexCode.startsWith("export default {")).toBe(true);
    expect(graphCode.startsWith("export default {")).toBe(true);
    expect(indexCode).not.toContain("JSON.parse(");
    expect(graphCode).not.toContain("JSON.parse(");
  });
});

describe("Campaign 3: Zero-Divergence MCP Loader & Unified pnpm lab DAG CLI", () => {
  it("MCP loader observes live markdown edits and newly added pages without stale registry.json", () => {
    const { f, makePage } = createBasicWikiFixture();
    f.write("wiki/concepts/live-a.md", makePage("live-a", "初始标题", "## 正文\n\n初始内容。"));
    const loader = createCachedAgentWikiLoader(f.root);

    expect(loader().getPage("live-a")?.title).toBe("初始标题");
    expect(loader().getPage("live-b")).toBeUndefined();

    // Add a brand-new markdown page & edit live-a title WITHOUT ever creating/updating registry.json
    f.write("wiki/concepts/live-a.md", makePage("live-a", "实时改名标题", "## 正文\n\n新内容。"));
    f.write("wiki/concepts/live-b.md", makePage("live-b", "新增实时页", "## 正文\n\n来自磁盘实时加载。"));

    expect(loader().getPage("live-a")?.title).toBe("实时改名标题");
    expect(loader().getPage("live-b")?.title).toBe("新增实时页");
    expect(loader().search("实时改名标题")[0]?.id).toBe("live-a");
  });

  it("DAG runner resolves topological order, detects cycles, and lab CLI parses commands + status", async () => {
    const order = resolveDagOrder(
      [
        { id: "c", description: "C", deps: ["a", "b"], run: () => ({ ok: true }) },
        { id: "b", description: "B", deps: ["a"], run: () => ({ ok: true }) },
        { id: "a", description: "A", deps: [], run: () => ({ ok: true }) },
      ],
      ["c"],
    );
    expect(order.map((n) => n.id)).toEqual(["a", "b", "c"]);

    expect(() =>
      resolveDagOrder(
        [
          { id: "x", description: "X", deps: ["y"], run: () => ({ ok: true }) },
          { id: "y", description: "Y", deps: ["x"], run: () => ({ ok: true }) },
        ],
        ["x"],
      ),
    ).toThrow(/依赖环.*x -> y -> x/);

    expect(parseLabCliArgs(["verify", "--dry-run", "--json"])).toEqual({
      command: "verify",
      dryRun: true,
      json: true,
    });

    const { f, makePage } = createBasicWikiFixture();
    f.write("wiki/concepts/s1.md", makePage("s1", "状态测试页", "## 状态\n\n正文。"));
    const buildReport = await executeDag(
      buildLabDagNodes(f.root),
      LAB_COMMAND_TARGETS.build,
      { root: f.root },
      { dryRun: true },
    );
    expect(buildReport.ok).toBe(true);
    expect(buildReport.order).toEqual([
      "check:deps",
      "typecheck",
      "wiki:build",
      "snapshot:warm",
      "vite:build",
    ]);

    const status = await collectLabStatus(f.root);
    expect(status.pages).toBe(1);
    expect(status.workflowLock.state).toBe("free");
    expect(
      (status.incrementalCache?.hits ?? 0) + (status.incrementalCache?.misses ?? status.pages),
    ).toBeGreaterThanOrEqual(1);
  });

  it("lab check & verify never run wiki:build and fail on dirty registry/index without mutating files", async () => {
    const { f, makePage } = createBasicWikiFixture();
    f.write("wiki/concepts/s1.md", makePage("s1", "状态测试页", "## 状态\n\n原始正文。"));
    const loaded = loadPages(join(f.root, "wiki"));
    expect(loaded.problems).toEqual([]);
    const initialRegistry = `${JSON.stringify(buildRegistry(loaded.pages), null, 2)}\n`;
    const initialIndex = renderIndex(loaded.pages);
    f.write("src/content/wiki/registry.json", initialRegistry);
    f.write("wiki/index.md", initialIndex);

    expect(checkContent(f.root).pageCount).toBe(1);

    // Dry-run check & verify DAGs must never include wiki:build
    for (const cmd of ["check", "verify"] as const) {
      const report = await executeDag(
        buildLabDagNodes(f.root),
        LAB_COMMAND_TARGETS[cmd],
        { root: f.root },
        { dryRun: true },
      );
      expect(report.ok).toBe(true);
      expect(report.order).not.toContain("wiki:build");
      expect(report.order).toContain("check:content");
    }

    // Mutate markdown summary on disk without rebuilding registry/index: checkContent must reject AND leave disk untouched
    const s1Path = join(f.root, "wiki/concepts/s1.md");
    writeFileSync(s1Path, readFileSync(s1Path, "utf8").replace("状态测试页摘要", "脏改动后未重建摘要"));
    expect(() => checkContent(f.root)).toThrow(/registry\.json 与磁盘正文不一致/);
    expect(readFileSync(join(f.root, "src/content/wiki/registry.json"), "utf8")).toBe(initialRegistry);
    expect(readFileSync(join(f.root, "wiki/index.md"), "utf8")).toBe(initialIndex);
  });

  it("P2-8, P3-5 & P3-7: lab --json captures child stdout cleanly, serve/mcp honor --dry-run, and buildMcpPackage fails fast on malformed pages", async () => {
    const { f, makePage } = createBasicWikiFixture();
    f.write("wiki/concepts/s1.md", makePage("s1", "状态测试页", "## 状态\n\n正文。"));
    f.write(
      "package.json",
      JSON.stringify(
        {
          name: "lab-json-fixture",
          private: true,
          scripts: {
            "noisy:ok": "node -e \"console.log('ok 依赖方向检查通过')\"",
            "noisy:fail":
              "node -e \"console.log('step stdout'); console.error('fatal lint error'); process.exit(1)\"",
          },
        },
        null,
        2,
      ),
    );

    // 1. P2-8: runPnpm with captureOutput=true suppresses child stdout leakage and captures error tails
    const writeSpy = vi.spyOn(process.stdout, "write");
    const okOutcome = await runPnpm(f.root, ["run", "noisy:ok"], { captureOutput: true });
    expect(okOutcome).toEqual({ ok: true, detail: undefined });
    const failOutcome = await runPnpm(f.root, ["run", "noisy:fail"], { captureOutput: true });
    expect(failOutcome.ok).toBe(false);
    expect(failOutcome.detail).toContain("fatal lint error");
    const leakedCalls = writeSpy.mock.calls.filter(([chunk]) => String(chunk).includes("依赖方向检查通过"));
    expect(leakedCalls).toEqual([]);
    writeSpy.mockRestore();

    // 2. Real CLI execution: `lab status --json`, `lab serve --dry-run [--json]`, `lab mcp --dry-run [--json]`
    const tsxCliPath = resolve(process.cwd(), "node_modules/tsx/dist/cli.mjs");
    const labCliPath = resolve(process.cwd(), "scripts/lab.ts");
    const runLabSubprocess = (args: readonly string[]) =>
      execFileSync(process.execPath, [tsxCliPath, labCliPath, ...args], {
        cwd: f.root,
        encoding: "utf8",
      });

    const statusParsed = JSON.parse(runLabSubprocess(["status", "--json"])) as { pages: number };
    expect(statusParsed.pages).toBe(1);

    const serveDryJson = JSON.parse(runLabSubprocess(["serve", "--dry-run", "--json"])) as {
      ok: boolean;
      command: string;
      dryRun: boolean;
      target: string;
    };
    expect(serveDryJson).toEqual({
      ok: true,
      command: "serve",
      dryRun: true,
      target: "pnpm run dev:all",
    });

    const mcpDryText = runLabSubprocess(["mcp", "--dry-run"]);
    expect(mcpDryText).toContain("DRY-RUN mcp -> pnpm run wiki:mcp");

    // Live `lab mcp --json` (without `--dry-run`) rejects `--json` cleanly (exit 2) instead of swallowing MCP JSON-RPC stdio
    expect(() => runLabSubprocess(["mcp", "--json"])).toThrow(
      /--json is not supported on live "mcp" sessions/,
    );

    // 3. P3-7 / Rebuttal R1: live MCP loader tolerates mid-edit malformed page, while buildMcpPackage fails fast!
    f.write("packages/mcp/src/cli.ts", "export {};\n");
    f.write("wiki/concepts/broken.md", "---\nid: broken\ntitle: [unclosed yaml\n---\n正文\n");
    expect(readLiveAgentPagesFromDisk(f.root).map((p) => p.id)).toEqual(["s1"]);
    await expect(buildMcpPackage(f.root)).rejects.toThrow(
      /Cannot build @infra-lab\/mcp with malformed wiki pages/,
    );
  });
});
