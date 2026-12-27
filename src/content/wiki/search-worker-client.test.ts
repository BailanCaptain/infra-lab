import { describe, expect, it, vi } from "vitest";
import { buildIndex, retrieve as retrieveSync } from "./retrieve";
import { createSearchWorkerHandler } from "./search.worker";
import {
  createSearchWorkerClient,
  resolveWikiApiPagesUrl,
  resolveWikiSearchBaseUrl,
  type SearchWorkerLike,
  type SearchWorkerRequest,
  type SearchWorkerResponse,
} from "./search-worker-client";
import { encodeTieredSearchIndex, type TieredProgressiveSnapshot } from "./tiered-index";

function createFakeWorkerEnv(fetchImpl: typeof fetch): {
  readonly worker: SearchWorkerLike;
  readonly sent: SearchWorkerRequest[];
  readonly triggerError: () => void;
} {
  const sent: SearchWorkerRequest[] = [];
  let terminated = false;
  const worker: SearchWorkerLike = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(msg) {
      if (terminated) return;
      sent.push(msg);
      queueMicrotask(() => {
        if (!terminated) handler(msg);
      });
    },
    terminate() {
      terminated = true;
    },
  };
  const handler = createSearchWorkerHandler((res: SearchWorkerResponse) => {
    if (!terminated) worker.onmessage?.({ data: res });
  }, fetchImpl);

  return {
    worker,
    sent,
    triggerError: () => {
      worker.onerror?.(new Error("worker crashed"));
    },
  };
}

describe("search-worker-client & search.worker", () => {
  const revBuild = "a".repeat(64);
  const revLive = "b".repeat(64);
  const pages = [
    {
      id: "kv-cache",
      type: "concept" as const,
      title: "KV Cache 显存预算",
      aliases: ["kv-budget"],
      summary: "管理注意力键值缓存块。",
      chapters: ["02"],
      evidence: "C",
      text: "正文专有技术符号 cumsum_group_list 与单次词脊点用于分片召回验证。",
    },
    {
      id: "acl-graph",
      type: "feature" as const,
      title: "ACLGraph 静态图捕获",
      aliases: ["aclgraph"],
      summary: "整图录图与余量边界。",
      chapters: ["04"],
      evidence: "C",
      text: "录图期可能触发 capture_model 显存穿透与退回 eager。",
    },
  ];
  const fullIndex = buildIndex(pages);
  const encodedBuild = encodeTieredSearchIndex(fullIndex, revBuild);
  const encodedLive = encodeTieredSearchIndex(
    buildIndex([
      ...pages,
      {
        id: "fresh-live-page",
        type: "param" as const,
        title: "Fresh Live Param",
        aliases: [],
        summary: "热发布新页面。",
        chapters: ["08"],
        evidence: "I",
        text: "仅存在于热发布版本中的独特正文字段 live_hot_token_99。",
      },
    ]),
    revLive,
  );

  it("resolves BASE_URL search paths cleanly for root, hash route, and GitHub Pages subpaths", () => {
    expect(resolveWikiSearchBaseUrl("./", "https://example.github.io/infra-lab/#/wiki/kv-cache")).toBe(
      "https://example.github.io/infra-lab/wiki-search/",
    );
    expect(resolveWikiSearchBaseUrl("/infra-lab/", "https://example.github.io/infra-lab/")).toBe(
      "https://example.github.io/infra-lab/wiki-search/",
    );
    expect(resolveWikiApiPagesUrl("https://example.github.io")).toBe(
      "https://example.github.io/api/wiki/pages",
    );
  });

  it("streams Tier-0 -> Tier-1 hits from Worker, cancels stale interactive queries, and switches to API on live revision", async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith(`/tier0-${revBuild}.json`)) {
        return new Response(JSON.stringify(encodedBuild.tier0), { status: 200 });
      }
      const shardMatch = /\/shard-([0-3][0-9a-f])-([a-f0-9]{64})\.json$/.exec(url);
      if (shardMatch && shardMatch[2] === revBuild) {
        return new Response(JSON.stringify(encodedBuild.shards[shardMatch[1]!]!), { status: 200 });
      }
      if (url.includes(`view=search-tier0&revision=${revLive}`)) {
        return new Response(JSON.stringify(encodedLive.tier0), { status: 200 });
      }
      const apiShard = /view=search-shard&bucket=([0-3][0-9a-f])&revision=([a-f0-9]{64})/.exec(url);
      if (apiShard && apiShard[2] === revLive) {
        return new Response(JSON.stringify(encodedLive.shards[apiShard[1]!]!), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const env = createFakeWorkerEnv(fetchMock);
    let currentRev = revBuild;
    const fallbackRetrieve = vi.fn(async (q: string) => retrieveSync(q, fullIndex));

    const client = createSearchWorkerClient({
      getRevision: () => currentRev,
      buildRevision: revBuild,
      createWorker: () => env.worker,
      canUseWorker: () => true,
      resolveSearchBaseUrl: () => "https://example.github.io/infra-lab/wiki-search/",
      resolveApiPagesUrl: () => "https://example.github.io/api/wiki/pages",
      fallbackRetrieve,
    });

    await client.preloadTier0();
    const tier0Snapshots: TieredProgressiveSnapshot[] = [];
    const hits = await client.retrieveProgressive("cumsum_group_list", {
      limit: 5,
      cancelPrevious: true,
      onTier0: (snap) => tier0Snapshots.push(snap),
    });
    expect(hits).toEqual(retrieveSync("cumsum_group_list", fullIndex, { limit: 5 }));
    expect(tier0Snapshots.length).toBe(1);
    expect(tier0Snapshots[0]?.pagesMeta).toEqual([
      { id: "kv-cache", type: "concept" },
      { id: "acl-graph", type: "feature" },
    ]);
    expect(
      requestedUrls.some((u) => u.startsWith("https://example.github.io/infra-lab/wiki-search/tier0-")),
    ).toBe(true);
    expect(requestedUrls.filter((u) => u.includes("/shard-")).length).toBeLessThanOrEqual(4);
    expect(fallbackRetrieve).not.toHaveBeenCalled();

    // Rapid interactive cancellation drops stale query without letting it resolve stale results
    const staleP = client.retrieveProgressive("脊点", { cancelPrevious: true });
    const freshP = client.retrieveProgressive("ACLGraph", { cancelPrevious: true });
    const [staleRes, freshRes] = await Promise.all([staleP, freshP]);
    expect(staleRes).toEqual([]);
    expect(freshRes[0]?.id).toBe("acl-graph");
    expect(env.sent.some((m) => m.type === "cancel")).toBe(true);

    // Hot revision switch automatically re-initializes Worker against /api/wiki/pages?view=search-*
    currentRev = revLive;
    const liveHits = await client.retrieve("live_hot_token_99", { limit: 5 });
    expect(liveHits.map((h) => h.id)).toEqual(["fresh-live-page"]);
    expect(
      requestedUrls.some((u) => u.includes(`/api/wiki/pages?view=search-tier0&revision=${revLive}`)),
    ).toBe(true);

    client.dispose();
  });

  it("transparently falls back to main-thread retrieve when Worker is unavailable or crashes mid-query", async () => {
    const fallbackRetrieve = vi.fn(async (q: string) => retrieveSync(q, fullIndex, { limit: 5 }));
    // 1. No-Worker environment (SSR / Node / legacy browser)
    const noWorkerClient = createSearchWorkerClient({
      getRevision: () => revBuild,
      buildRevision: revBuild,
      canUseWorker: () => false,
      fallbackRetrieve,
    });
    const ssrHits = await noWorkerClient.retrieve("脊点");
    expect(ssrHits.map((h) => h.id)).toEqual(["kv-cache"]);
    expect(fallbackRetrieve).toHaveBeenCalledTimes(1);

    // 2. Worker crash during in-flight query triggers seamless fallback
    const env = createFakeWorkerEnv(vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch);
    const crashClient = createSearchWorkerClient({
      getRevision: () => revBuild,
      buildRevision: revBuild,
      createWorker: () => env.worker,
      canUseWorker: () => true,
      resolveSearchBaseUrl: () => "http://localhost/wiki-search/",
      resolveApiPagesUrl: () => "http://localhost/api/wiki/pages",
      fallbackRetrieve,
    });
    const inFlight = crashClient.retrieve("ACLGraph");
    env.triggerError();
    const recovered = await inFlight;
    expect(recovered[0]?.id).toBe("acl-graph");
    expect(crashClient.isWorkerBroken()).toBe(true);
    expect(fallbackRetrieve).toHaveBeenCalledTimes(2);
    crashClient.dispose();
  });

  it("keeps concurrent non-interactive queries alive during interactive cancel, settles older revision queries, and falls back to buildRevision when offline", async () => {
    let releaseSlowShard!: () => void;
    const slowShardGate = new Promise<void>((resolve) => {
      releaseSlowShard = resolve;
    });
    let liveApiOffline = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(`/tier0-${revBuild}.json`)) {
        return new Response(JSON.stringify(encodedBuild.tier0), { status: 200 });
      }
      const shardMatch = /\/shard-([0-3][0-9a-f])-([a-f0-9]{64})\.json$/.exec(url);
      if (shardMatch && shardMatch[2] === revBuild) {
        await slowShardGate;
        return new Response(JSON.stringify(encodedBuild.shards[shardMatch[1]!]!), { status: 200 });
      }
      if (liveApiOffline && url.includes(`/api/wiki/pages`)) {
        return new Response("offline", { status: 503 });
      }
      if (url.includes(`view=search-tier0&revision=${revLive}`)) {
        return new Response(JSON.stringify(encodedLive.tier0), { status: 200 });
      }
      const apiShard = /view=search-shard&bucket=([0-3][0-9a-f])&revision=([a-f0-9]{64})/.exec(url);
      if (apiShard && apiShard[2] === revLive) {
        return new Response(JSON.stringify(encodedLive.shards[apiShard[1]!]!), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const env = createFakeWorkerEnv(fetchMock);
    let currentRev = revBuild;
    const client = createSearchWorkerClient({
      getRevision: () => currentRev,
      buildRevision: revBuild,
      createWorker: () => env.worker,
      canUseWorker: () => true,
      resolveSearchBaseUrl: () => "https://example.github.io/infra-lab/wiki-search/",
      resolveApiPagesUrl: () => "https://example.github.io/api/wiki/pages",
      fallbackRetrieve: async () => [],
    });

    // 1. Non-interactive retrieve (assistant) is NOT cancelled by a subsequent interactive cancelPrevious query
    const bgQuery = client.retrieve("cumsum_group_list", { limit: 5 });
    const interactive1 = client.retrieveProgressive("脊点", { cancelPrevious: true });
    const interactive2 = client.retrieveProgressive("ACLGraph", { cancelPrevious: true });
    releaseSlowShard();

    const [bgHits, i1Hits, i2Hits] = await Promise.all([bgQuery, interactive1, interactive2]);
    expect(bgHits.map((h) => h.id)).toEqual(["kv-cache"]);
    expect(i1Hits).toEqual([]);
    expect(i2Hits[0]?.id).toBe("acl-graph");

    // 2. Revision switch settles in-flight older-revision queries instead of hanging
    let holdOldShard!: () => void;
    const oldShardGate = new Promise<void>((resolve) => {
      holdOldShard = resolve;
    });
    const fetchSwitch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(`/tier0-${revBuild}.json`)) {
        return new Response(JSON.stringify(encodedBuild.tier0), { status: 200 });
      }
      const shardMatch = /\/shard-([0-3][0-9a-f])-([a-f0-9]{64})\.json$/.exec(url);
      if (shardMatch && shardMatch[2] === revBuild) {
        await oldShardGate;
        return new Response(JSON.stringify(encodedBuild.shards[shardMatch[1]!]!), { status: 200 });
      }
      if (url.includes(`view=search-tier0&revision=${revLive}`)) {
        return new Response(JSON.stringify(encodedLive.tier0), { status: 200 });
      }
      const apiShard = /view=search-shard&bucket=([0-3][0-9a-f])&revision=([a-f0-9]{64})/.exec(url);
      if (apiShard && apiShard[2] === revLive) {
        return new Response(JSON.stringify(encodedLive.shards[apiShard[1]!]!), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const envSwitch = createFakeWorkerEnv(fetchSwitch);
    let revSwitch = revBuild;
    const switchClient = createSearchWorkerClient({
      getRevision: () => revSwitch,
      buildRevision: revBuild,
      createWorker: () => envSwitch.worker,
      canUseWorker: () => true,
      resolveSearchBaseUrl: () => "https://example.github.io/infra-lab/wiki-search/",
      resolveApiPagesUrl: () => "https://example.github.io/api/wiki/pages",
      fallbackRetrieve: async () => [],
    });
    const oldInFlight = switchClient.retrieve("cumsum_group_list");
    revSwitch = revLive;
    const newInFlight = switchClient.retrieve("live_hot_token_99");
    holdOldShard();
    const [oldSettled, newSettled] = await Promise.all([oldInFlight, newInFlight]);
    expect(oldSettled).toEqual([]);
    expect(newSettled.map((h) => h.id)).toEqual(["fresh-live-page"]);
    switchClient.dispose();

    // 3. Offline after live revision switch: API 503 falls back cleanly to built-in buildRevision static files
    liveApiOffline = true;
    currentRev = revLive;
    const offlineHits = await client.retrieve("cumsum_group_list");
    expect(offlineHits.map((h) => h.id)).toEqual(["kv-cache"]);

    // 4. Online HTTP 409 Conflict on live revision MUST propagate instead of serving stale buildRevision shards
    const fetchConflict = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/wiki/pages")) {
        return new Response(JSON.stringify({ error: "正文版本与目录不一致，请刷新知识库。" }), {
          status: 409,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify(encodedBuild.tier0), { status: 200 });
    }) as unknown as typeof fetch;
    const conflictEnv = createFakeWorkerEnv(fetchConflict);
    const conflictClient = createSearchWorkerClient({
      getRevision: () => revLive,
      buildRevision: revBuild,
      createWorker: () => conflictEnv.worker,
      canUseWorker: () => true,
      resolveSearchBaseUrl: () => "https://example.github.io/infra-lab/wiki-search/",
      resolveApiPagesUrl: () => "https://example.github.io/api/wiki/pages",
      fallbackRetrieve: async () => {
        throw new Error("正文版本与目录不一致，请刷新知识库。");
      },
    });
    await expect(conflictClient.retrieve("cumsum_group_list")).rejects.toThrow(/不一致|失败/);
    conflictClient.dispose();

    // 5. Partial shard failure with 0 hits (`脊点 unknownwordxyz`) surfaces error instead of false zero-match
    const { searchShardBucket, searchShardBucketHex } = await import("./tiered-index");
    const targetBucket = searchShardBucketHex(searchShardBucket("脊点"));
    const partialFailEnv = createFakeWorkerEnv((async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(`/tier0-${revBuild}.json`)) {
        return new Response(JSON.stringify(encodedBuild.tier0), { status: 200 });
      }
      if (url.includes(`/shard-${targetBucket}-`)) {
        return new Response("gateway error", { status: 503 });
      }
      const shardMatch = /\/shard-([0-3][0-9a-f])-([a-f0-9]{64})\.json$/.exec(url);
      if (shardMatch) {
        return new Response(JSON.stringify(encodedBuild.shards[shardMatch[1]!]!), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch);
    const partialClient = createSearchWorkerClient({
      getRevision: () => revBuild,
      buildRevision: revBuild,
      createWorker: () => partialFailEnv.worker,
      canUseWorker: () => true,
      resolveSearchBaseUrl: () => "https://example.github.io/infra-lab/wiki-search/",
      resolveApiPagesUrl: () => "https://example.github.io/api/wiki/pages",
      fallbackRetrieve: async () => {
        throw new Error("shard load failed");
      },
    });
    await expect(partialClient.retrieveProgressive("脊点 unknownwordxyz")).rejects.toThrow();
    partialClient.dispose();

    client.dispose();
  });

  it("#32-4d: reports fallback usage from Worker on preload/query so live reconnect bumps sessionEpoch and resets sticky fallback session", async () => {
    let apiOnline = false;
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("/api/wiki/pages")) {
        if (!apiOnline) return new Response("offline", { status: 503 });
        if (url.includes(`view=search-tier0&revision=${revLive}`)) {
          return new Response(JSON.stringify(encodedLive.tier0), { status: 200 });
        }
        const apiShard = /view=search-shard&bucket=([0-3][0-9a-f])&revision=([a-f0-9]{64})/.exec(url);
        if (apiShard && apiShard[2] === revLive) {
          return new Response(JSON.stringify(encodedLive.shards[apiShard[1]!]!), { status: 200 });
        }
      }
      if (url.endsWith(`/tier0-${revBuild}.json`)) {
        return new Response(JSON.stringify(encodedBuild.tier0), { status: 200 });
      }
      const shardMatch = /\/shard-([0-3][0-9a-f])-([a-f0-9]{64})\.json$/.exec(url);
      if (shardMatch && shardMatch[2] === revBuild) {
        return new Response(JSON.stringify(encodedBuild.shards[shardMatch[1]!]!), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const env = createFakeWorkerEnv(fetchMock);
    let sessionEpoch = 0;
    const fallbackEvents: Array<{ loaded: string; expected: string }> = [];
    const client = createSearchWorkerClient({
      getRevision: () => revLive,
      getSessionEpoch: () => sessionEpoch,
      buildRevision: revBuild,
      onFallbackUsed: (loaded, expected) => {
        fallbackEvents.push({ loaded, expected });
      },
      createWorker: () => env.worker,
      canUseWorker: () => true,
      resolveSearchBaseUrl: () => "https://example.github.io/infra-lab/wiki-search/",
      resolveApiPagesUrl: () => "https://example.github.io/api/wiki/pages",
      fallbackRetrieve: async () => [],
    });

    // Offline search under revLive falls back to revBuild and invokes onFallbackUsed
    const offlineHits = await client.retrieve("cumsum_group_list");
    expect(offlineHits.map((h) => h.id)).toEqual(["kv-cache"]);
    expect(fallbackEvents).toEqual([{ loaded: revBuild, expected: revLive }]);
    expect(await client.retrieve("live_hot_token_99")).toEqual([]);

    // Live API recovers and reader bumps liveSyncEpoch -> Worker resets session and finds live_hot_token_99
    apiOnline = true;
    sessionEpoch += 1;
    const liveHits = await client.retrieve("live_hot_token_99");
    expect(liveHits.map((h) => h.id)).toEqual(["fresh-live-page"]);
    expect(requestedUrls.some((u) => u.includes(`view=search-tier0&revision=${revLive}`))).toBe(true);

    client.dispose();
  });

  it("transmits pagesMeta over the Worker message channel exactly once per session/revision (including immediate Tier-0 completion)", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(`/tier0-${revBuild}.json`)) {
        return new Response(JSON.stringify(encodedBuild.tier0), { status: 200 });
      }
      const shardMatch = /\/shard-([0-3][0-9a-f])-([a-f0-9]{64})\.json$/.exec(url);
      if (shardMatch && shardMatch[2] === revBuild) {
        return new Response(JSON.stringify(encodedBuild.shards[shardMatch[1]!]!), { status: 200 });
      }
      if (url.includes(`view=search-tier0&revision=${revLive}`)) {
        return new Response(JSON.stringify(encodedLive.tier0), { status: 200 });
      }
      const apiShard = /view=search-shard&bucket=([0-3][0-9a-f])&revision=([a-f0-9]{64})/.exec(url);
      if (apiShard && apiShard[2] === revLive) {
        return new Response(JSON.stringify(encodedLive.shards[apiShard[1]!]!), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const postedResponses: SearchWorkerResponse[] = [];
    let terminated = false;
    const worker: SearchWorkerLike = {
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      postMessage(msg) {
        if (terminated) return;
        queueMicrotask(() => {
          if (!terminated) handler(msg);
        });
      },
      terminate() {
        terminated = true;
      },
    };
    const handler = createSearchWorkerHandler((res: SearchWorkerResponse) => {
      postedResponses.push(res);
      if (!terminated) worker.onmessage?.({ data: res });
    }, fetchMock);

    let currentRev = revBuild;
    const client = createSearchWorkerClient({
      getRevision: () => currentRev,
      buildRevision: revBuild,
      createWorker: () => worker,
      canUseWorker: () => true,
      resolveSearchBaseUrl: () => "https://example.github.io/infra-lab/wiki-search/",
      resolveApiPagesUrl: () => "https://example.github.io/api/wiki/pages",
      fallbackRetrieve: async () => [],
    });

    // 1. Query that finishes immediately on Tier-0 (no preload before it) delivers pagesMeta once on final-hits
    const immediateHits = await client.retrieveProgressive("kv-cache");
    expect(immediateHits[0]?.id).toBe("kv-cache");
    expect(client.getCachedPagesMeta()).toEqual([
      { id: "kv-cache", type: "concept" },
      { id: "acl-graph", type: "feature" },
    ]);

    // 2. Subsequent queries on the same revision reuse cached pagesMeta without re-cloning over postMessage
    const tier0Snaps: TieredProgressiveSnapshot[] = [];
    await client.retrieveProgressive("cumsum_group_list", { onTier0: (s) => tier0Snaps.push(s) });
    await client.retrieve("ACLGraph");
    const metasForBuildRev = postedResponses.filter(
      (m) =>
        (m.type === "tier0-ready" || m.type === "tier0-hits" || m.type === "final-hits") &&
        m.revision === revBuild &&
        Array.isArray(m.pagesMeta) &&
        m.pagesMeta.length > 0,
    );
    expect(metasForBuildRev.length).toBe(1);
    expect(tier0Snaps[0]?.pagesMeta).toEqual([
      { id: "kv-cache", type: "concept" },
      { id: "acl-graph", type: "feature" },
    ]);

    // 3. Revision switch transmits the new revision's pagesMeta exactly once
    currentRev = revLive;
    await client.retrieve("live_hot_token_99");
    await client.retrieve("ACLGraph");
    const metasForLiveRev = postedResponses.filter(
      (m) =>
        (m.type === "tier0-ready" || m.type === "tier0-hits" || m.type === "final-hits") &&
        m.revision === revLive &&
        Array.isArray(m.pagesMeta) &&
        m.pagesMeta.length > 0,
    );
    expect(metasForLiveRev.length).toBe(1);
    expect(client.getCachedPagesMeta().map((p) => p.id)).toContain("fresh-live-page");

    // 4. P3 #9 regression: cancelling query 1 while its once-per-session pagesMeta response is in flight
    // must still populate cachedPagesMeta for query 2 (even without preloadTier0).
    let holdShard!: () => void;
    const shardGate = new Promise<void>((resolve) => {
      holdShard = resolve;
    });
    const fetchRace = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(`/tier0-${revBuild}.json`)) {
        return new Response(JSON.stringify(encodedBuild.tier0), { status: 200 });
      }
      const shardMatch = /\/shard-([0-3][0-9a-f])-([a-f0-9]{64})\.json$/.exec(url);
      if (shardMatch) {
        await shardGate;
        return new Response(JSON.stringify(encodedBuild.shards[shardMatch[1]!]!), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;
    const raceEnv = createFakeWorkerEnv(fetchRace);
    const raceClient = createSearchWorkerClient({
      getRevision: () => revBuild,
      buildRevision: revBuild,
      createWorker: () => raceEnv.worker,
      canUseWorker: () => true,
      resolveSearchBaseUrl: () => "https://example.github.io/infra-lab/wiki-search/",
      resolveApiPagesUrl: () => "https://example.github.io/api/wiki/pages",
      fallbackRetrieve: async () => [],
    });
    const q1 = raceClient.retrieveProgressive("cumsum_group_list", { cancelPrevious: true });
    // Let tier0-hits for q1 run before cancelling q1 with q2
    await new Promise((r) => setTimeout(r, 15));
    const q2 = raceClient.retrieveProgressive("ACLGraph", { cancelPrevious: true });
    holdShard();
    await Promise.all([q1, q2]);
    expect(raceClient.getCachedPagesMeta()).toEqual([
      { id: "kv-cache", type: "concept" },
      { id: "acl-graph", type: "feature" },
    ]);
    raceClient.dispose();

    client.dispose();
  });
});
