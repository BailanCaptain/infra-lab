import { type ChildProcess, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { runBuild } from "../scripts/wiki/build";
import { runStagedIntegration } from "../scripts/wiki/integration-run";
import { saveRawSnapshot } from "../scripts/wiki/raw";
import { approveReview } from "../scripts/wiki/review";
import { handbookFixture, wikiFixture } from "../scripts/wiki/test-fixture";
import { retrieve } from "../src/content/wiki/retrieve";
import { readKnowledgeSnapshot } from "./snapshot";

const fixtures: ReturnType<typeof wikiFixture>[] = [];
const children: ChildProcess[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode !== null) continue;
    await new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.kill();
    });
  }
  for (const f of fixtures.splice(0)) f.cleanup();
});

it("the running server observes new publications without restart and refuses an interrupted publication", async () => {
  const f = wikiFixture();
  fixtures.push(f);
  f.write("wiki/HANDBOOK.md", handbookFixture());
  const raw = saveRawSnapshot(join(f.root, "wiki"), "新增知识用于解释人工设置。\n");
  const source = `raw:${raw.slice(4)}#L1`;
  const page = (id: string, title: string) =>
    `---\nid: ${id}\ntitle: ${title}\ntype: source\nsummary: ${title}\nsources: [${source}]\nevidence: I\nupdated: '2026-09-15'\n---\n## 一句话\n${title}\n`;
  f.write("wiki/sources/a.md", page("a", "原有条目"));
  f.write("wiki/_drafts/b.md", page("b", "新增知识"));
  runBuild(f.root);
  const first = await readKnowledgeSnapshot(f.root);
  const proposal = await runStagedIntegration(
    f.root,
    {
      id: "integration",
      cwd: "",
      args: [],
      stdin: "",
      timeoutMs: 1000,
      allowedWrites: ["sources/**", "_drafts/_integration.json"],
    },
    ["b"],
    "2026-09-15",
    {
      runAgent: async (req) => {
        writeFileSync(join(req.cwd, "sources/b.md"), page("b", "新增知识"));
        writeFileSync(
          join(req.cwd, "_drafts/_integration.json"),
          JSON.stringify({ promoted: ["b"], merged: [], rejected: [] }),
        );
        return { id: req.id, ok: true, exitCode: 0, stderrTail: "" };
      },
      validate: () => [],
    },
  );
  const child = spawn(
    process.execPath,
    ["--import", import.meta.resolve("tsx"), fileURLToPath(new URL("./index.ts", import.meta.url))],
    {
      cwd: f.root,
      env: { ...process.env, WIKI_SERVER_PORT: "0" },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  children.push(child);
  const base = await new Promise<string>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`server startup timeout: ${output}`)), 10000);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error(output));
    });
    child.stderr!.on("data", (chunk) => {
      output += chunk;
    });
    child.stdout!.on("data", (chunk) => {
      output += chunk;
      const url = /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0];
      if (url) {
        clearTimeout(timer);
        resolve(url);
      }
    });
  });
  const health = async () => fetch(`${base}/api/wiki/health`);
  expect(await (await health()).json()).toMatchObject({ pages: 1 });
  const reader = async () => fetch(`${base}/api/wiki/pages`);
  const firstReader = await reader();
  expect(firstReader.headers.get("cache-control")).toBe("no-cache");
  const firstEtag = firstReader.headers.get("etag")!;
  const firstManifest = (await firstReader.json()) as {
    kind: string;
    revision: string;
    registry: { pages: { id: string; file: string; hasSources?: boolean; sources?: unknown }[] };
    pageTexts?: unknown;
  };
  expect(firstManifest.kind).toBe("manifest");
  expect(firstManifest.pageTexts).toBeUndefined();
  expect(firstManifest.registry.pages).toMatchObject([{ id: "a", file: "sources/a.md", hasSources: true }]);
  expect(firstManifest.registry.pages[0]?.sources).toBeUndefined();
  expect(firstEtag).toBe(`"${firstManifest.revision}:manifest"`);

  // Both `"<rev>:manifest"` and legacy `"<rev>"` return 304 Not Modified
  const unchanged = await fetch(`${base}/api/wiki/pages`, {
    headers: { "If-None-Match": firstEtag },
  });
  expect(unchanged.status).toBe(304);
  expect(await unchanged.text()).toBe("");
  const legacyUnchanged = await fetch(`${base}/api/wiki/pages`, {
    headers: { "If-None-Match": `"${firstManifest.revision}"` },
  });
  expect(legacyUnchanged.status).toBe(304);

  // Backward-compatible `?full=1` still returns complete ReaderSnapshot with pageTexts
  const fullResp = await fetch(`${base}/api/wiki/pages?full=1`);
  expect(fullResp.status).toBe(200);
  expect(await fullResp.json()).toMatchObject({ pageTexts: [{ file: "sources/a.md" }] });

  // On-demand single-page detail, pagination, graph, search-tier0 & search-shard
  const detailResp = await fetch(`${base}/api/wiki/pages/a`);
  expect(detailResp.status).toBe(200);
  const detailJson = (await detailResp.json()) as {
    id: string;
    file: string;
    text?: string;
    packedCompiled?: unknown;
    sources: string[];
  };
  expect(detailJson).toMatchObject({ id: "a", file: "sources/a.md" });
  expect(detailJson.text).toBeUndefined();
  expect(detailJson.packedCompiled).toBeDefined();
  expect(detailJson.sources.length).toBeGreaterThan(0);
  expect((await fetch(`${base}/api/wiki/pages/nonexistent`)).status).toBe(404);

  const pageSlice = await fetch(`${base}/api/wiki/pages?offset=0&limit=1`);
  expect(pageSlice.status).toBe(200);
  expect(await pageSlice.json()).toMatchObject({ kind: "manifest", total: 1, offset: 0, limit: 1 });

  const graphResp = await fetch(`${base}/api/wiki/pages?view=graph`);
  expect(graphResp.status).toBe(200);
  expect(await graphResp.json()).toMatchObject({ revision: firstManifest.revision, edges: [] });

  const tier0Resp = await fetch(`${base}/api/wiki/pages?view=search-tier0`);
  expect(tier0Resp.status).toBe(200);
  expect(await tier0Resp.json()).toMatchObject({ revision: firstManifest.revision });

  const shardResp = await fetch(`${base}/api/wiki/pages?view=search-shard&bucket=00`);
  expect(shardResp.status).toBe(200);
  expect(await shardResp.json()).toMatchObject({ revision: firstManifest.revision });
  expect((await fetch(`${base}/api/wiki/pages?view=search-shard&bucket=ff`)).status).toBe(400);

  for (const input of [null, { message: 3 }, { message: "", sessionId: {} }]) {
    const invalid = await fetch(`${base}/api/wiki/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-wiki-review": "1", origin: base },
      body: JSON.stringify(input),
    });
    expect(invalid.status).toBe(400);
  }
  await expect(
    approveReview(f.root, proposal.reviewId, {
      afterWrite: () => {
        throw new Error("interrupt");
      },
    }),
  ).rejects.toThrow("interrupt");
  expect((await health()).status).toBe(503);
  expect((await reader()).status).toBe(503);
  expect(
    (
      await fetch(`${base}/api/wiki/pages`, {
        headers: { "If-None-Match": firstEtag },
      })
    ).status,
  ).toBe(503);
  const published = await fetch(`${base}/api/wiki/reviews/${proposal.reviewId}/approve`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-wiki-review": "1", origin: base },
    body: JSON.stringify({ revision: proposal.reviewId }),
  });
  expect(published.status, await published.text()).toBe(200);
  expect(await (await health()).json()).toMatchObject({ pages: 2 });
  const readerResult = (await (await fetch(`${base}/api/wiki/pages?revalidate=1`)).json()) as {
    kind: string;
    revision: string;
    registry: { pages: { id: string; file: string }[] };
  };
  expect(readerResult.kind).toBe("manifest");
  expect(readerResult.registry.pages).toHaveLength(2);
  const detailB = (await (await fetch(`${base}/api/wiki/pages/b?includeText=1`)).json()) as {
    file: string;
    text: string;
  };
  expect(detailB.file).toBe("sources/b.md");
  expect(detailB.text).toContain("新增知识");

  // Previous generation stays reachable via pinned `?revision=` (2-gen recentRevisions retention), unknown rev returns 409
  const prevPinned = await fetch(`${base}/api/wiki/pages/a?revision=${firstManifest.revision}`);
  expect(prevPinned.status).toBe(200);
  expect(prevPinned.headers.get("cache-control")).toContain("immutable");
  expect((await fetch(`${base}/api/wiki/pages/a?revision=${"0".repeat(64)}`)).status).toBe(409);

  const next = await readKnowledgeSnapshot(f.root);
  expect(retrieve("新增知识", next.index).some((hit) => hit.id === "b")).toBe(true);
  expect(first.registry.pages).toHaveLength(1);
});
