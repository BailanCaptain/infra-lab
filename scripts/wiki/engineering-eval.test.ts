import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { deriveParamDisplayTitle } from "../../src/content/wiki/param-display";
import {
  buildIndex,
  deserializeSearchIndex,
  retrieve,
  serializeSearchIndex,
} from "../../src/content/wiki/retrieve";
import { registrySchema } from "../../src/content/wiki/schema";
import {
  createTieredIndexSession,
  encodeTieredSearchIndex,
  SEARCH_SHARD_COUNT,
} from "../../src/content/wiki/tiered-index";
import { createCachedAgentWikiLoader, loadAgentWiki } from "./agent-access";
import { localFixVersions, repoGitStamp } from "./chat-trace";
import { loadPages } from "./pages";

const evalCaseSchema = z
  .object({
    id: z.string().min(1),
    category: z.enum([
      "error-trace",
      "exact-param",
      "exact-concept",
      "arch-deploy",
      "colloquial",
      "negative",
    ]),
    query: z.string().min(1),
    expectedTop1: z.string().min(1).optional(),
    expectedAnyTop3: z.array(z.string().min(1)).min(1).optional(),
    expectEmpty: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.expectEmpty) {
      if (val.category !== "negative") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${val.id}: expectEmpty cases must use category="negative"`,
        });
      }
      if (val.expectedTop1 || val.expectedAnyTop3) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${val.id}: negative cases cannot declare expectedTop1/expectedAnyTop3`,
        });
      }
    } else if (!val.expectedAnyTop3 || val.expectedAnyTop3.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${val.id}: every positive eval case must declare non-empty expectedAnyTop3`,
      });
    }
  });

const evalSuiteSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
  cases: z.array(evalCaseSchema).min(189),
});

const REQUIRED_EXACT_TOP1_CASE_IDS = [
  // All 40 exact Top-1 cases MUST remain present AND declare expectedTop1 (prevents silent replacement or stripping!)
  "err-ei0006-exact",
  "param-shared-engram",
  "param-quantized-allreduce",
  "param-multistream-engram",
  "param-kv-pool-range-debug",
  "param-runtime-config",
  "param-runtime-config-hot-reload",
  "param-megamoe-shared-expert",
  "param-gdn-prefill-checkpoints",
  "param-enable-fused-mc2-3",
  "param-sfa-dcp-tmajor",
  "param-enable-mlapo",
  "param-ascend-store-connector",
  "param-fuse-norm-quant",
  "param-enable-super-kernel",
  "param-combine-quant-mode",
  "param-use-layerwise",
  "param-hccl-buffsize",
  "concept-paged-attention",
  "concept-chunked-prefill",
  "concept-prefix-caching",
  "hccl-ifname-exact",
  "hccl-if-ip-exact",
  "compile-npugraph-ex-underscore-exact",
  "compile-torchair-exact",
  "compile-fake-impl-exact",
  "moe-distribute-dispatch-exact",
  "moe-distribute-combine-exact",
  "moe-dispatch-ffn-combine-exact",
  "quant-modelslim-desc-exact",
  "cann-davinci-manager-exact",
  "cann-libascend-hal-exact",
  "cann-drv-get-dev-info-exact",
  "cann-507008-exact",
  "param-enable-fused-mc2-exact",
  "param-weight-nz-mode-exact",
  "param-enable-npugraph-ex-exact",
  "param-enable-cpu-binding-exact",
  "body-ai-core-cumsum-group-list",
  "body-ai-core-swiglu-quant-single-tensor",
] as const;

const REQUIRED_CRITICAL_CASE_IDS = [
  ...REQUIRED_EXACT_TOP1_CASE_IDS,
  // Key boundary, negative-control, and xhigh corpus-backfeed anchors
  "col-310p-bf16-and-vocab-parallel-boundary",
  "err-cann-smmu-retcode-0x26",
  "col-fa3-mixed-batch-crash",
  "col-dcp-block-table-overflow",
  "col-sleep-wakeup-moe-transpose",
  "neg-adj-code-507036",
  "neg-adj-code-ez3004",
  "neg-adj-code-161999",
  "neg-adj-code-ei0008",
  "xhigh-err00100-aclgraph-capture-contrast",
  "xhigh-err00100-aclnn-broadcast-contrast",
  "xhigh-207001-oom-stale-lasterr",
  "xhigh-e19999-mooncake-hcomm-reg",
  "xhigh-err03005-torchair-scope",
  "xhigh-roce-ibv-post-send-wqe",
] as const;

function resolveLiveRevision(root: string, registryRaw: string): string {
  let gitHead = "";
  try {
    gitHead = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    gitHead = "no-git";
  }
  return createHash("sha256").update(`${gitHead}\n${registryRaw}`, "utf8").digest("hex");
}

describe("engineering-eval-suite（212 页真实知识库工程检索、反退化与负例基准）", () => {
  const root = process.cwd();
  const registryRaw = readFileSync(join(root, "src/content/wiki/registry.json"), "utf8");
  const registry = registrySchema.parse(JSON.parse(registryRaw));
  const loadedDisk = loadPages(join(root, "wiki"));
  const bodyByFile = new Map(loadedDisk.pages.map((p) => [p.file, p.body.trim()]));
  const pages = registry.pages.map((page) => {
    const body = bodyByFile.get(page.file) ?? "";
    const derived = deriveParamDisplayTitle(page, body);
    return {
      ...page,
      ...(derived !== page.title ? { displayTitle: derived } : {}),
      text: body,
    };
  });
  const liveRevision = resolveLiveRevision(root, registryRaw);
  const fullIndex = buildIndex(pages);
  const browserIndex = deserializeSearchIndex(serializeSearchIndex(fullIndex, liveRevision));
  const encodedTiered = encodeTieredSearchIndex(fullIndex, liveRevision);
  const agentWiki = loadAgentWiki(root);

  const suite = evalSuiteSchema.parse(
    JSON.parse(readFileSync(new URL("./engineering-eval-suite.json", import.meta.url), "utf8")),
  );

  it("真实 registry.json 与磁盘正文同步（212 篇含 54 篇正式参数页），基准集含 189+ 题（170+ 正例、19+ 负例、无重复 ID/query、必选关键用例零缺失）", () => {
    expect(registry.pages.length).toBe(212);
    expect(registry.pages.length).toBe(loadedDisk.pages.length);
    expect(registry.pages.filter((p) => p.type === "param").length).toBe(54);

    const knownIds = new Set(registry.pages.map((p) => p.id));
    const positives = suite.cases.filter((c) => !c.expectEmpty);
    const negatives = suite.cases.filter((c) => c.expectEmpty);
    expect(suite.cases.length).toBeGreaterThanOrEqual(189);
    expect(positives.length).toBeGreaterThanOrEqual(170);
    expect(negatives.length).toBeGreaterThanOrEqual(19);

    const seenIds = new Set<string>();
    const seenNormQueries = new Set<string>();
    for (const c of suite.cases) {
      expect(seenIds.has(c.id), `duplicate case id: ${c.id}`).toBe(false);
      seenIds.add(c.id);
      const normQ = c.query.trim().toLowerCase().replace(/\s+/g, " ");
      expect(seenNormQueries.has(normQ), `duplicate normalized query on ${c.id}: ${c.query}`).toBe(false);
      seenNormQueries.add(normQ);
    }
    for (const reqId of REQUIRED_CRITICAL_CASE_IDS) {
      expect(seenIds.has(reqId), `missing required critical eval case: ${reqId}`).toBe(true);
    }
    const exactIdSet = new Set(positives.filter((c) => Boolean(c.expectedTop1)).map((c) => c.id));
    for (const reqTop1Id of REQUIRED_EXACT_TOP1_CASE_IDS) {
      expect(
        exactIdSet.has(reqTop1Id),
        `required exact Top-1 case lost expectedTop1 assertion: ${reqTop1Id}`,
      ).toBe(true);
    }

    for (const c of positives) {
      if (c.expectedTop1) expect(knownIds.has(c.expectedTop1), `${c.id}: ${c.expectedTop1}`).toBe(true);
      expect(
        (c.expectedAnyTop3 ?? []).length,
        `${c.id}: expectedAnyTop3 must stay focused (<= 3 targets)`,
      ).toBeLessThanOrEqual(3);
      for (const expectedId of c.expectedAnyTop3 ?? []) {
        expect(knownIds.has(expectedId), `${c.id}: ${expectedId}`).toBe(true);
      }
    }
  });

  it("满足精确参数/概念 Top-1 = 100%（>=40 题）、正向工程查询 100% Top-3 召回率、负例与相邻错误码零误命中，且三路含图扩展与 v2 分级分片索引 0.00% 差异", async () => {
    const positives = suite.cases.filter((c) => !c.expectEmpty);
    const exactCases = positives.filter((c) => Boolean(c.expectedTop1));
    const negatives = suite.cases.filter((c) => c.expectEmpty);

    const exactMisses: string[] = [];
    const top3Misses: string[] = [];
    const tier0Json = JSON.stringify(encodedTiered.tier0);
    const tier0Bytes = Buffer.byteLength(tier0Json, "utf8");
    const shardBytesByHex = new Map<string, number>();
    const shardJsonByHex = new Map<string, string>();
    let maxShardBytes = 0;
    for (const [hex, payload] of Object.entries(encodedTiered.shards)) {
      const json = JSON.stringify(payload);
      const bytes = Buffer.byteLength(json, "utf8");
      shardJsonByHex.set(hex, json);
      shardBytesByHex.set(hex, bytes);
      if (bytes > maxShardBytes) maxShardBytes = bytes;
    }
    expect(Object.keys(encodedTiered.shards)).toHaveLength(SEARCH_SHARD_COUNT);
    expect(tier0Bytes, `Tier-0 raw size must stay <= 200 KB (got ${tier0Bytes} B)`).toBeLessThanOrEqual(
      200 * 1024,
    );
    expect(
      maxShardBytes,
      `Max Tier-1 shard raw size must stay <= 48 KB (got ${maxShardBytes} B)`,
    ).toBeLessThanOrEqual(48 * 1024);

    const tieredSession = createTieredIndexSession({
      expectedRevision: liveRevision,
      loadTier0: async () => JSON.parse(tier0Json),
      loadShard: async (hex) => JSON.parse(shardJsonByHex.get(hex)!),
    });
    const parsedTier0 = JSON.parse(tier0Json);
    const parsedShardByHex = new Map<string, unknown>(
      [...shardJsonByHex.entries()].map(([hex, json]) => [hex, JSON.parse(json)]),
    );

    const coldQueryBytes: number[] = [];
    for (const c of positives) {
      const hits = retrieve(c.query, fullIndex, { limit: 5 });
      const browserHits = retrieve(c.query, browserIndex, { limit: 5 });
      expect(browserHits, `serialized parity for ${c.id}`).toEqual(hits);

      const tieredHits = await tieredSession.retrieve(c.query, { limit: 5 });
      expect(tieredHits, `v2 tiered parity for ${c.id}`).toEqual(hits);

      const expandedDirect = retrieve(c.query, fullIndex, { limit: 5, expand: true });
      const expandedBrowser = retrieve(c.query, browserIndex, { limit: 5, expand: true });
      expect(expandedBrowser, `serialized expanded parity for ${c.id}`).toEqual(expandedDirect);
      const expandedTiered = await tieredSession.retrieve(c.query, { limit: 5, expand: true });
      expect(expandedTiered, `v2 tiered expanded parity for ${c.id}`).toEqual(expandedDirect);

      // Measure cold single-query download footprint (Tier-0 + touched unique shards) via real
      // createTieredIndexSession across all positive queries, reusing pre-parsed immutable payloads.
      const touched = new Set<string>();
      const probeSession = createTieredIndexSession({
        expectedRevision: liveRevision,
        loadTier0: async () => parsedTier0,
        loadShard: async (hex) => {
          touched.add(hex);
          return parsedShardByHex.get(hex)!;
        },
      });
      await probeSession.ensureShardsForQuery(c.query);
      let totalB = tier0Bytes;
      for (const hex of touched) totalB += shardBytesByHex.get(hex) ?? 0;
      coldQueryBytes.push(totalB);

      const agentHits = agentWiki.search(c.query, 5);
      expect(
        agentHits.map((h) => `${h.id}:${h.how ?? ""}`),
        `agentWiki full expanded parity for ${c.id}`,
      ).toEqual(expandedDirect.slice(0, 5).map((h) => `${h.id}:${h.how}`));

      const top3Ids = hits.slice(0, 3).map((h) => h.id);
      if (c.expectedTop1 && hits[0]?.id !== c.expectedTop1) {
        exactMisses.push(
          `${c.id} ("${c.query}") -> got #1=${hits[0]?.id ?? "none"}, expected ${c.expectedTop1}`,
        );
      }
      if (c.expectedAnyTop3 && !c.expectedAnyTop3.some((id) => top3Ids.includes(id))) {
        top3Misses.push(
          `${c.id} ("${c.query}") -> top3=[${top3Ids.join(", ")}], expected one of [${c.expectedAnyTop3.join(", ")}]`,
        );
      }
    }

    for (const neg of negatives) {
      const fullNeg = retrieve(neg.query, fullIndex, { limit: 5 });
      const tieredNeg = await tieredSession.retrieve(neg.query, { limit: 5 });
      expect(tieredNeg, `v2 tiered negative parity for ${neg.id}`).toEqual(fullNeg);
    }

    coldQueryBytes.sort((a, b) => a - b);
    const p50Idx = Math.min(coldQueryBytes.length - 1, Math.floor(coldQueryBytes.length * 0.5));
    const p95Idx = Math.min(coldQueryBytes.length - 1, Math.floor(coldQueryBytes.length * 0.95));
    const p50Bytes = coldQueryBytes[p50Idx] ?? 0;
    const p95Bytes = coldQueryBytes[p95Idx] ?? 0;
    expect(p50Bytes, `P50 cold query download must stay <= 512 KB (got ${p50Bytes} B)`).toBeLessThanOrEqual(
      512 * 1024,
    );
    expect(p95Bytes, `P95 cold query download must stay < 1 MB (got ${p95Bytes} B)`).toBeLessThan(
      1024 * 1024,
    );

    expect(exactCases.length).toBeGreaterThanOrEqual(40);
    expect(exactMisses, "Exact param/concept Top-1 misses").toEqual([]);

    expect(
      top3Misses,
      `Expected 100% Top-3 recall across all ${positives.length} positive cases; misses:\n${top3Misses.join("\n")}`,
    ).toEqual([]);

    // Body-contribution regression guard: blanking all page bodies must drop recall sharply on
    // body-grounded diagnostic & mechanism queries (proving metadata/aliases alone cannot pass the suite!)
    const emptyBodyIndex = buildIndex(pages.map((p) => ({ ...p, text: "" })));
    const bodyDependentIds = [
      "err-107030",
      "err-capture-model-oom-trace",
      "err-cann-smmu-retcode-0x26",
      "compile-ez9999-tiling-contrast",
      "quant-modelslim-shard-mismatch",
      "body-aclrt-sync-stream-timeout",
      "body-init-ascend-model-parallel",
      "body-vllm-disable-compile-cache",
      "body-a5-megamoe-quant-types",
      "body-set-pytorch-npu-alloc-env",
      "body-breakable-aclgraph-updatable",
      "body-pinned-mem-register-info",
      "body-worker-dp-world-size",
      "body-tpot-histogram-metric",
      "body-w8a8-dynamic-fused-moe-310",
      "body-mooncake-get-transfer-results",
      "body-custom-model-deepseek-v41",
      "body-ai-core-cumsum-group-list",
      "body-ai-core-swiglu-quant-single-tensor",
    ];
    let fullBodyHits = 0;
    let emptyBodyHits = 0;
    for (const id of bodyDependentIds) {
      const tc = positives.find((c) => c.id === id);
      expect(tc, `missing body-dependent case ${id}`).toBeDefined();
      const fullTop3 = retrieve(tc!.query, fullIndex, { limit: 3 }).map((h) => h.id);
      const emptyTop3 = retrieve(tc!.query, emptyBodyIndex, { limit: 3 }).map((h) => h.id);
      if (tc!.expectedAnyTop3!.some((t) => fullTop3.includes(t))) fullBodyHits += 1;
      if (tc!.expectedAnyTop3!.some((t) => emptyTop3.includes(t))) emptyBodyHits += 1;
    }
    expect(fullBodyHits).toBe(bodyDependentIds.length);
    expect(
      emptyBodyHits,
      `Blanking all page bodies must collapse body-grounded recall (got ${emptyBodyHits}/${bodyDependentIds.length})`,
    ).toBeLessThanOrEqual(2);
    // Per-page body ablation: blanking ONLY ai-core or host-memory-and-hugepages body must drop its body-grounded case
    const ablatedByPage = new Map<string, ReturnType<typeof buildIndex>>();
    for (const [pageId, caseId] of [
      ["ai-core", "body-ai-core-cumsum-group-list"],
      ["ai-core", "body-ai-core-swiglu-quant-single-tensor"],
      ["host-memory-and-hugepages", "err-cann-smmu-retcode-0x26"],
    ] as const) {
      const tc = positives.find((c) => c.id === caseId)!;
      let ablated = ablatedByPage.get(pageId);
      if (!ablated) {
        ablated = buildIndex(pages.map((p) => (p.id === pageId ? { ...p, text: "" } : p)));
        ablatedByPage.set(pageId, ablated);
      }
      const ablatedTop3 = retrieve(tc.query, ablated, { limit: 3 }).map((h) => h.id);
      expect(
        tc.expectedAnyTop3!.some((t) => ablatedTop3.includes(t)),
        `Blanking ${pageId} body alone must drop ${caseId} (got [${ablatedTop3.join(", ")}])`,
      ).toBe(false);
    }
    // Also verify overall suite recall drops meaningfully (>10 percentage points) when bodies are blanked
    const overallEmptyHits = positives.filter((c) => {
      const eTop3 = retrieve(c.query, emptyBodyIndex, { limit: 3 }).map((h) => h.id);
      return c.expectedAnyTop3!.some((t) => eTop3.includes(t));
    }).length;
    expect(overallEmptyHits / positives.length).toBeLessThan(0.92);

    // Whole-token posting guard: verify critical CANN/HCCL/GE/MC2/HAL tokens have real index postings
    // rather than matching accidentally via fuzzy prefix overlap.
    for (const token of [
      "ei0002",
      "ei0004",
      "ei0009",
      "ej0001",
      "ez3002",
      "ez3003",
      "507008",
      "107002",
      "el0004",
      "drvgetdevinfo",
      "rasocketconnect",
      "moedistributedispatch",
      "moedistributecombine",
      "dispatchffncombine",
      "torchair",
      "npugraphex",
      "fakeimpl",
    ]) {
      expect(fullIndex.postings.has(token), `expected whole-token posting for "${token}"`).toBe(true);
    }

    // Canonical mechanism pages must genuinely land in Top-3 on their dedicated fault queries
    const canonicalMechanismChecks: ReadonlyArray<[string, string]> = [
      ["AssertionError: expert_map is required for MC2 token dispatch.", "moe-comm-dispatch"],
      ["ValueError: fused mc2 op cannot be used with hierarchy communication.", "moe-comm-dispatch"],
      ["BackendCompilerFailed npugraph_ex GE compile graph failed", "npugraph-ex"],
      ["There was no fake impl registered for custom op Meta", "dev-new-model-and-custom-op"],
      ["107002 ACL_ERROR_RT_CONTEXT_NULL aclrtSetDevice failed", "ascend-runtime-and-tuning"],
      [
        "DP adjusted local rank is out of bounds for devices ASCEND_RT_VISIBLE_DEVICES",
        "ascend-runtime-and-tuning",
      ],
      ["RaSocketConnect failed: No route to host", "cann-hccl"],
    ];
    for (const [query, mustHitTop3] of canonicalMechanismChecks) {
      const top3 = retrieve(query, fullIndex, { limit: 3 }).map((h) => h.id);
      expect(top3, `canonical query "${query}" -> [${top3.join(", ")}]`).toContain(mustHitTop3);
    }

    // Same-code / adjacent-code contrast pairs must demonstrate targeted RELATIVE ranking
    // (a generic identical ordering cannot trivially pass!)
    const rankOf = (ids: readonly string[], target: string): number => {
      const idx = ids.indexOf(target);
      return idx === -1 ? Number.POSITIVE_INFINITY : idx;
    };
    const contrastPairs: ReadonlyArray<{
      label: string;
      queryA: string;
      preferA: string;
      overA: string;
      queryB: string;
      preferB: string;
      overB: string;
    }> = [
      {
        label: "EI0006 link-establish vs EI0002 Notify wait",
        queryA: "EI0006 Getting socket times out [Wait][LinkEstablish]",
        preferA: "cann-hccl",
        overA: "inference-troubleshooting",
        queryB: "EI0002 The wait execution of the Notify register times out",
        preferB: "inference-troubleshooting",
        overB: "cann-hccl",
      },
      {
        label: "EZ9999 tiling/compile vs EZ9999+507015 AICore runtime",
        queryA: "EZ9999 coreNum is 0, tiling failed CheckMlaAttrs",
        preferA: "npugraph-ex",
        overA: "inference-troubleshooting",
        queryB: "EZ9999 AclrtSynchronizeStreamWithTimeout 507015 aicore exception",
        preferB: "inference-troubleshooting",
        overB: "npugraph-ex",
      },
      {
        label: "507008 HAL/SoC vs EL0004 memory allocation",
        queryA: "507008 ACL_ERROR_RT_SOC_VERSION drvGetDevInfo failed",
        preferA: "ascend-runtime-and-tuning",
        overA: "device-memory",
        queryB: "EL0004: Failed to allocate memory.",
        preferB: "device-memory",
        overB: "ascend-runtime-and-tuning",
      },
      {
        label: "MC2 expert_map vs ModelSlim quant config",
        queryA: "AssertionError: expert_map is required for MC2 token dispatch.",
        preferA: "moe-comm-dispatch",
        overA: "quantization",
        queryB: "ERROR: ModelSlim Quantization Config Not Found quant_model_description.json",
        preferB: "quantization",
        overB: "moe-comm-dispatch",
      },
    ];
    for (const pair of contrastPairs) {
      const hitsA = retrieve(pair.queryA, fullIndex, { limit: 6 }).map((h) => h.id);
      const hitsB = retrieve(pair.queryB, fullIndex, { limit: 6 }).map((h) => h.id);
      expect(hitsA.slice(0, 3), `${pair.label} A top3 -> [${hitsA.slice(0, 3).join(", ")}]`).toContain(
        pair.preferA,
      );
      expect(hitsB.slice(0, 3), `${pair.label} B top3 -> [${hitsB.slice(0, 3).join(", ")}]`).toContain(
        pair.preferB,
      );
      expect(
        rankOf(hitsA, pair.preferA),
        `${pair.label} A: expected ${pair.preferA} ahead of ${pair.overA} in [${hitsA.join(", ")}]`,
      ).toBeLessThan(rankOf(hitsA, pair.overA));
      expect(
        rankOf(hitsB, pair.preferB),
        `${pair.label} B: expected ${pair.preferB} ahead of ${pair.overB} in [${hitsB.join(", ")}]`,
      ).toBeLessThan(rankOf(hitsB, pair.overB));
    }

    for (const neg of negatives) {
      expect(retrieve(neg.query, fullIndex, { limit: 5 }), `negative case ${neg.id}`).toEqual([]);
      expect(retrieve(neg.query, browserIndex, { limit: 5 }), `browser negative case ${neg.id}`).toEqual([]);
      expect(agentWiki.search(neg.query, 5), `agentWiki negative case ${neg.id}`).toEqual([]);
    }
  });

  it("不依赖硬编码数字错误码路由表：未收录报错码的干净索引对 CANN/HCCL/GE 错误码返回空命中", () => {
    const cleanIndex = buildIndex([
      {
        id: "inference-troubleshooting",
        title: "通用排障导览",
        summary: "演示不含任何数字错误码时的检索行为。",
        aliases: [],
        chapters: ["19"],
        evidence: "C",
        relations: [],
        text: "## 先看阶段边界\n\n当请求超时时，先核对入口与调度日志。",
      },
    ]);
    for (const code of [
      "507015",
      "507034",
      "507035",
      "161002",
      "107030",
      "507008",
      "107002",
      "EI0004",
      "EI0009",
      "EZ3002",
      "EL0004",
    ]) {
      expect(retrieve(code, cleanIndex, { limit: 5 })).toEqual([]);
    }

    // Param displayTitle parity check ("size" Top-4 matches production snapshot build across both loadAgentWiki and MCP createCachedAgentWikiLoader)
    const cachedMcpWiki = createCachedAgentWikiLoader(root)();
    const sizeTop4 = retrieve("size", browserIndex, { limit: 6 })
      .slice(0, 4)
      .map((h) => h.id);
    expect(sizeTop4).toEqual([
      "size-40a1c2ca47b8",
      "finegrained-tp-config-05b83fcdcf7d",
      "kvpp-config-0445bd352140",
      "replica-search-beam-size-6556d1650a62",
    ]);
    expect(
      agentWiki
        .search("size", 6)
        .filter((h) => h.how !== "related")
        .slice(0, 4)
        .map((h) => h.id),
    ).toEqual(sizeTop4);
    expect(
      cachedMcpWiki
        .search("size", 6)
        .filter((h) => h.how !== "related")
        .slice(0, 4)
        .map((h) => h.id),
    ).toEqual(sizeTop4);

    // Empty body never falls back to indexing YAML frontmatter comments in loadAgentWiki or createCachedAgentWikiLoader
    const tmpRoot = mkdtempSync(join(tmpdir(), "wiki-empty-body-"));
    try {
      mkdirSync(join(tmpRoot, "wiki/concepts"), { recursive: true });
      mkdirSync(join(tmpRoot, "src/content/wiki"), { recursive: true });
      writeFileSync(
        join(tmpRoot, "wiki/concepts/empty-body.md"),
        [
          "---",
          "# frontmatteronlytokenxyz",
          "id: empty-body",
          "title: 空正文测试页",
          "type: concept",
          "origin: direct",
          "summary: 验证空正文不会把 YAML 注释送入检索索引。",
          "aliases: []",
          "chapters: ['01']",
          "sources:",
          "  - https://github.com/vllm-project/vllm-ascend/pull/1",
          "relations: []",
          "verified: []",
          "evidence: C",
          "contradicts: []",
          "updated: '2026-11-26'",
          "---",
          "",
        ].join("\n"),
      );
      writeFileSync(
        join(tmpRoot, "src/content/wiki/registry.json"),
        JSON.stringify({
          version: 1,
          pages: [
            {
              id: "empty-body",
              title: "空正文测试页",
              type: "concept",
              origin: "direct",
              summary: "验证空正文不会把 YAML 注释送入检索索引。",
              aliases: [],
              chapters: ["01"],
              order: 500,
              prerequisites: [],
              sources: ["https://github.com/vllm-project/vllm-ascend/pull/1"],
              verified: [],
              evidence: "C",
              relations: [],
              related: [],
              contradicts: [],
              updated: "2026-11-26",
              file: "concepts/empty-body.md",
              backlinks: [],
            },
          ],
        }),
      );
      expect(loadAgentWiki(tmpRoot).search("frontmatteronlytokenxyz", 5)).toEqual([]);
      expect(createCachedAgentWikiLoader(tmpRoot)().search("frontmatteronlytokenxyz", 5)).toEqual([]);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("覆盖 V1 Git 血缘（离线自包含临时仓库 + 可选本地克隆）：回移/显式撤销/patch-id撤销/合并提交/松散ref缓存失效", () => {
    // V1 (CI clean-checkout safe!): Always run a self-contained temp git repository verifying
    // direct commits, cherry-picks, explicit reverts, patch-id reverts with own PR number, merge commits,
    // and loose-ref cache invalidation — even before `pnpm wiki:clone` runs!
    const tmpGitRoot = mkdtempSync(join(tmpdir(), "f6-git-lineage-"));
    try {
      const repoDir = join(tmpGitRoot, "tools/repos/vllm");
      mkdirSync(join(tmpGitRoot, "wiki/seeds"), { recursive: true });
      mkdirSync(repoDir, { recursive: true });
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", repoDir, ...args], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: "f6-test",
            GIT_AUTHOR_EMAIL: "f6@example.com",
            GIT_COMMITTER_NAME: "f6-test",
            GIT_COMMITTER_EMAIL: "f6@example.com",
          },
        }).trim();
      git("init", "-b", "main");
      writeFileSync(join(repoDir, "a.py"), "x = 1\n", "utf8");
      git("add", "a.py");
      git("commit", "-m", "initial commit");
      const baseSha = git("rev-parse", "HEAD");

      // Release branch before #101 lands on main
      git("checkout", "-b", "releases/v0.34.0", baseSha);
      git("checkout", "main");

      // Direct PR #101 on main
      writeFileSync(join(repoDir, "a.py"), "x = 2\n", "utf8");
      git("add", "a.py");
      git("commit", "-m", "fix: handle edge case (#101)");
      const sha101 = git("rev-parse", "HEAD");

      // Cherry-pick (from #101) (#102) onto releases/v0.34.0
      git("checkout", "releases/v0.34.0");
      writeFileSync(join(repoDir, "a.py"), "x = 2\n", "utf8");
      git("add", "a.py");
      git("commit", "-m", "[Cherry-pick] fix: handle edge case (from #101) (#102)");
      const sha102 = git("rev-parse", "HEAD");
      git("checkout", "main");

      // PR #201 then reverted by patch-id revert PR #205 whose subject ends in (#205), NOT (#201)!
      writeFileSync(join(repoDir, "b.py"), "y = 10\n", "utf8");
      git("add", "b.py");
      git("commit", "-m", "fix: new feature (#201)");
      const sha201 = git("rev-parse", "HEAD");
      git("revert", "--no-commit", sha201);
      git("commit", "-m", 'Revert "fix: new feature" (#205)');
      const sha205 = git("rev-parse", "HEAD");

      // PR #210 reverted by explicit `This reverts commit <sha>`
      writeFileSync(join(repoDir, "c.py"), "z = 1\n", "utf8");
      git("add", "c.py");
      git("commit", "-m", "fix: explicit revert target (#210)");
      const sha210 = git("rev-parse", "HEAD");
      git("revert", "--no-commit", sha210);
      git("commit", "-m", `Revert explicit\n\nThis reverts commit ${sha210}.`);
      const sha210Rev = git("rev-parse", "HEAD");

      // Merge-commit PR #300
      git("checkout", "-b", "feat-300", baseSha);
      writeFileSync(join(repoDir, "d.py"), "w = 1\n", "utf8");
      git("add", "d.py");
      git("commit", "-m", "feat work");
      git("checkout", "main");
      git("merge", "--no-ff", "feat-300", "-m", "Merge pull request #300 from dev/feat-300");
      const mainTip = git("rev-parse", "HEAD");

      writeFileSync(
        join(tmpGitRoot, "wiki/seeds/vllm-ascend-code.yaml"),
        [
          "repos:",
          "  vllm:",
          "    url: https://github.com/vllm-project/vllm",
          "    path: tools/repos/vllm",
          "    refs:",
          `      "releases/v0.34.0": "${sha102}"`,
          `      main: "${mainTip}"`,
          "features: []",
          "",
        ].join("\n"),
        "utf8",
      );

      const syn101 = localFixVersions(tmpGitRoot, "vllm-project/vllm", 101);
      expect(syn101.status).toBe("found");
      if (syn101.status === "found") {
        expect(syn101.commit).toBe(sha101);
        const rel = syn101.pins.find((p) => p.ref === "releases/v0.34.0");
        expect(rel?.contains).toBe(true);
        expect(rel?.cherryPickCommit).toBe(sha102);
      }

      // Patch-id revert with its own PR number (#205) MUST mark #201 contains=false!
      const syn201 = localFixVersions(tmpGitRoot, "vllm-project/vllm", 201);
      expect(syn201.status).toBe("found");
      if (syn201.status === "found") {
        const mp = syn201.pins.find((p) => p.ref === "main");
        expect(mp?.contains).toBe(false);
        expect(mp?.commitAncestor).toBe(true);
        expect(mp?.revertedBy).toBe(sha205);
      }

      // Explicit `This reverts commit <sha>` revert MUST mark #210 contains=false!
      const syn210 = localFixVersions(tmpGitRoot, "vllm-project/vllm", 210);
      expect(syn210.status).toBe("found");
      if (syn210.status === "found") {
        const mp = syn210.pins.find((p) => p.ref === "main");
        expect(mp?.contains).toBe(false);
        expect(mp?.commitAncestor).toBe(true);
        expect(mp?.revertedBy).toBe(sha210Rev);
      }

      const syn300 = localFixVersions(tmpGitRoot, "vllm-project/vllm", 300);
      expect(syn300.status).toBe("found");

      // P2#1: Adding a loose ref without changing HEAD or packed-refs MUST invalidate in-memory git caches!
      const stampBefore = repoGitStamp(repoDir);
      expect(localFixVersions(tmpGitRoot, "vllm-project/vllm", 404).status).toBe("no-local-commit");
      git("checkout", "--detach", baseSha);
      writeFileSync(join(repoDir, "e.py"), "e = 404\n", "utf8");
      git("add", "e.py");
      git("commit", "-m", "fix: loose ref commit (#404)");
      const sha404 = git("rev-parse", "HEAD");
      git("checkout", "main");
      git("update-ref", "refs/remotes/origin/releases/v0.99.0", sha404);
      expect(repoGitStamp(repoDir)).not.toBe(stampBefore);
      expect(localFixVersions(tmpGitRoot, "vllm-project/vllm", 404).status).toBe("found");

      // R3 P2#2: Linked worktree stamp MUST also reflect loose ref updates in shared commondir!
      const wtDir = join(tmpGitRoot, "linked-wt");
      git("worktree", "add", "--detach", wtDir, baseSha);
      const wtStampBefore = repoGitStamp(wtDir);
      git("update-ref", "refs/heads/main", sha101);
      expect(repoGitStamp(wtDir)).not.toBe(wtStampBefore);
      git("update-ref", "refs/heads/main", mainTip);

      // R6 P1#3: Revert committed on a topic branch, merged into main via --no-ff, and topic branch pruned MUST still mark PR reverted!
      git("checkout", "main");
      writeFileSync(join(repoDir, "side_revert.py"), "x = 510\n", "utf8");
      git("add", "side_revert.py");
      git("commit", "-m", "fix: side branch fix (#510)");
      const sha510 = git("rev-parse", "HEAD");
      git("checkout", "-b", "topic-revert-510");
      git("revert", "--no-edit", sha510);
      const sha510Rev = git("rev-parse", "HEAD");
      git("checkout", "main");
      git("merge", "--no-ff", "-m", "Merge topic-revert-510 into main", "topic-revert-510");
      git("branch", "-D", "topic-revert-510");
      const mainAfterMergeRevert = git("rev-parse", "HEAD");
      writeFileSync(
        join(tmpGitRoot, "wiki/seeds/vllm-ascend-code.yaml"),
        `repos:\n  vllm:\n    url: https://github.com/vllm-project/vllm\n    path: tools/repos/vllm # inline comment (R6 P1#2)\n    refs:\n      main: "${mainAfterMergeRevert}"\n      "releases/v0.34.0": "${sha102}"\nfeatures: []\n`,
        "utf8",
      );
      const syn510 = localFixVersions(tmpGitRoot, "vllm-project/vllm", 510);
      expect(syn510.status).toBe("found");
      if (syn510.status === "found") {
        const mp = syn510.pins.find((p) => p.ref === "main");
        expect(mp?.contains).toBe(false);
        expect(mp?.revertedBy).toBe(sha510Rev);
      }

      // R6 P2#2: Cherry-pick trailer naming a DIFFERENT 40-char SHA sharing the same 7-char prefix MUST NOT falsely match!
      git("checkout", "-b", "rel-collision-26", sha102);
      const fakeCollidingSha =
        `${sha510.slice(0, 7)}${"0".repeat(33)}`.toLowerCase() === sha510.toLowerCase()
          ? `${sha510.slice(0, 7)}${"1".repeat(33)}`
          : `${sha510.slice(0, 7)}${"0".repeat(33)}`;
      writeFileSync(join(repoDir, "cp_collision.py"), "y = 1\n", "utf8");
      git("add", "cp_collision.py");
      git("commit", "-m", `chore: unrelated pick\n\n(cherry picked from commit ${fakeCollidingSha})`);
      const relWithCollision = git("rev-parse", "HEAD");
      writeFileSync(
        join(tmpGitRoot, "wiki/seeds/vllm-ascend-code.yaml"),
        `repos:\n  vllm:\n    url: https://github.com/vllm-project/vllm\n    path: tools/repos/vllm # inline comment\n    refs:\n      main: "${mainAfterMergeRevert}"\n      "releases/v0.34.0": "${relWithCollision}"\nfeatures: []\n`,
        "utf8",
      );
      const syn510Rel = localFixVersions(tmpGitRoot, "vllm-project/vllm", 510);
      expect(syn510Rel.status).toBe("found");
      if (syn510Rel.status === "found") {
        const relPin = syn510Rel.pins.find((p) => p.ref === "releases/v0.34.0");
        expect(relPin?.contains).toBe(false);
        expect(relPin?.cherryPickCommit).toBeUndefined();
      }

      // R7 P2#1: Merge PR whose parent-1 diff touches 1 file (while parent-2 differs on many files) reverted by
      // an inverse patch commit without an explicit SHA or PR number MUST still be detected as reverted!
      git("checkout", "-b", "feat-merge-520", baseSha);
      writeFileSync(join(repoDir, "merge_a.py"), "x = 520\n", "utf8");
      git("add", "merge_a.py");
      git("commit", "-m", "feat: add merge_a");
      git("checkout", "main");
      git("merge", "--no-ff", "-m", "Merge pull request #520 from feat/merge-a", "feat-merge-520");
      git("branch", "-D", "feat-merge-520");
      git("rm", "merge_a.py");
      git("commit", "-m", 'Revert "feat: add merge_a" (#521)');
      const sha520Undo = git("rev-parse", "HEAD");
      writeFileSync(
        join(tmpGitRoot, "wiki/seeds/vllm-ascend-code.yaml"),
        `repos:\n  vllm:\n    url: https://github.com/vllm-project/vllm\n    path: tools/repos/vllm # inline comment\n    refs:\n      main: "${sha520Undo}"\n      "releases/v0.34.0": "${relWithCollision}"\nfeatures: []\n`,
        "utf8",
      );
      const syn520 = localFixVersions(tmpGitRoot, "vllm-project/vllm", 520);
      expect(syn520.status).toBe("found");
      if (syn520.status === "found") {
        const mp = syn520.pins.find((p) => p.ref === "main");
        expect(mp?.contains).toBe(false);
        expect(mp?.revertedBy).toBe(sha520Undo);
      }
    } finally {
      rmSync(tmpGitRoot, { recursive: true, force: true });
    }

    // Live clone lineage assertions (run whenever optional local clones are present)
    if (existsSync(join(root, "tools/repos/vllm-ascend/.git"))) {
      const check20050 = localFixVersions(root, "vllm-project/vllm-ascend", 20050);
      expect(check20050.status).toBe("found");
      if (check20050.status === "found") {
        const rel34 = check20050.pins.find((p) => p.ref === "releases/v0.34.0");
        expect(check20050.commit.startsWith("152444e7")).toBe(true);
        expect(rel34).toMatchObject({ contains: true, commitAncestor: true });
        // The historical cherry-pick belongs only to the old release clone.
        const rel30 = check20050.pins.find((p) => p.ref === "releases/v0.30.0");
        if (rel30) {
          expect(rel30.contains).toBe(true);
          expect(rel30.cherryPickCommit?.startsWith("6c89cf46")).toBe(true);
        }
      }
      const check17659 = localFixVersions(root, "vllm-project/vllm-ascend", 17659);
      expect(check17659.status).toBe("found");
      if (check17659.status === "found") {
        const mainPin = check17659.pins.find((p) => p.ref === "main");
        expect(mainPin?.contains).toBe(false);
        expect(mainPin?.commitAncestor).toBe(true);
        expect(mainPin?.revertedBy?.startsWith("5a12ca24")).toBe(true);
      }
      const check9780 = localFixVersions(root, "vllm-project/vllm-ascend", 9780);
      expect(check9780.status).toBe("found");
      if (check9780.status === "found") {
        const main9780 = check9780.pins.find((p) => p.ref === "main");
        expect(main9780?.contains).toBe(false);
        expect(main9780?.commitAncestor).toBe(true);
        expect(main9780?.revertedBy?.startsWith("7388730f")).toBe(true);
      }
    }
    if (existsSync(join(root, "tools/repos/vllm/.git"))) {
      const check55223 = localFixVersions(root, "vllm-project/vllm", 55223);
      expect(check55223.status).toBe("found");
      if (check55223.status === "found") {
        expect(check55223.commits?.length).toBeGreaterThanOrEqual(2);
      }
      const check498 = localFixVersions(root, "vllm-project/vllm", 498);
      expect(check498.status).toBe("found");
      // P1#3 live check: vLLM #58208 reverted by #59125 (cf971b41)
      const check58208 = localFixVersions(root, "vllm-project/vllm", 58208);
      expect(check58208.status).toBe("found");
      if (check58208.status === "found") {
        const main58208 = check58208.pins.find((p) => p.ref === "main");
        expect(main58208?.contains).toBe(false);
        expect(main58208?.revertedBy?.startsWith("cf971b41")).toBe(true);
      }
    }
  }, 60_000);

  it("十六进制错误码精确防碰撞：相邻 hex 零误命中，等价前导零可命中", () => {
    // Retrieve hex fuzzy guard: adjacent hex codes never collide; equivalent leading-zero hex matches
    const hexIdx = buildIndex([
      {
        id: "hex-a",
        title: "C000000A",
        aliases: [],
        summary: "",
        chapters: [],
        evidence: "C",
        text: "",
      },
      {
        id: "ret-26",
        title: "retcode0x26",
        aliases: [],
        summary: "",
        chapters: [],
        evidence: "C",
        text: "",
      },
    ]);
    expect(retrieve("C000000B", hexIdx, { limit: 5 })).toEqual([]);
    expect(retrieve("retcode0x026", hexIdx, { limit: 5 }).map((h) => h.id)).toEqual(["ret-26"]);
  });
});
