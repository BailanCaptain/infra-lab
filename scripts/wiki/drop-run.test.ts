import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RunAgent } from "./batch";
import { acceptBatch, readBatch, saveBatch } from "./drop-batch";
import { validateDropReceipt } from "./drop-receipt";
import { MAX_DROP_REPAIR_ROUNDS, startDrop } from "./drop-run";
import { approveReview, readReview } from "./review";
import { handbookFixture, wikiFixture } from "./test-fixture";
import { atomicText, digest } from "./workflow";

const fixtures: ReturnType<typeof wikiFixture>[] = [];
const tempDirs: string[] = [];
afterEach(() => {
  for (const f of fixtures.splice(0)) f.cleanup();
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const createDropFixture = () => {
  const f = wikiFixture();
  fixtures.push(f);
  f.write("wiki/HANDBOOK.md", handbookFixture());
  f.write("wiki/log.md", "# log\n");
  return f;
};

const sourcePage = (id: string, sourceRef: string, body = "缓存保留来源与版本条件。") =>
  `---\nid: ${id}\ntitle: ${id}\ntype: source\nsummary: 缓存行为说明\nsources: [${sourceRef}]\nevidence: "I"\nupdated: '2026-11-15'\n---\n${body}\n`;

describe("drop-run v3/v4 coexistence, previousOutput repair context, and persistent repairRounds", () => {
  it("starts new batches at protocol 4, keeps interrupted legacy v3 batches on protocol 3 with 100% cache reuse on retry, and switches to v4 only on explicit newAttempt", async () => {
    const f = createDropFixture();
    const bNew = await acceptBatch(f.root, {
      key: "new-v4-batch",
      items: [{ name: "note.md", text: "新批次默认使用协议四完成整合与复核。" }],
    });

    const makeAgent = (counter: { calls: number; seenProtocols: number[] }): RunAgent => {
      return async (req) => {
        counter.calls++;
        const p = JSON.parse(req.stdin);
        counter.seenProtocols.push(p.protocol);
        let result: unknown;
        if (p.mode === "drop-extract" || p.mode === "drop-read") {
          result = {
            summary: "缓存版本说明",
            quotes: [p.materials[0].text],
            conditions: ["v0.26"],
            topics: [{ name: "缓存", query: "缓存" }],
          };
        } else if (p.mode === "drop-discover") {
          result = {
            read: [],
            fetch: [],
            search: [],
            pages: [
              {
                path: "sources/cache-note.md",
                reason: "新增独立资料页",
                toc: { part: "references", section: "测试资料" },
                evidence: [p.notes[0].ref],
                comparisons: [],
              },
            ],
            question: "",
            report: "整理为独立资料页",
            done: true,
            outcome: { kind: "integrate", reason: "新增资料页", comparisons: [] },
          };
        } else if (p.mode === "drop-generate") {
          result = {
            text: sourcePage("cache-note", p.notes[0].ref),
            diagrams: [],
            revision: null,
          };
        } else {
          result = { issues: [], contradictions: [], report: "核对无误" };
        }
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify(result),
        };
      };
    };

    // 1. Brand-new batch runs at protocol: 4
    const v4Stats = { calls: 0, seenProtocols: [] as number[] };
    const doneV4 = await (await startDrop(f.root, bNew.id, {}, { runAgent: makeAgent(v4Stats) })).done;
    expect(doneV4.protocol).toBe(4);
    expect(doneV4.state).toBe("review");
    expect(new Set(v4Stats.seenProtocols)).toEqual(new Set([4]));
    const reviewV4 = readReview(f.root, doneV4.reviewId!);
    expect(reviewV4.payload.drop?.protocol).toBe(4);
    expect(reviewV4.payload.drop?.receipt?.protocol).toBe(4);

    // 2. Isolated constructed historical v3 batch interrupted mid-run after 2 cached calls!
    const fLegacy = createDropFixture();
    const bV3 = await acceptBatch(fLegacy.root, {
      key: "legacy-v3-interrupted",
      items: [{ name: "legacy.md", text: "存量 v3 批次在中断后应原协议无损续跑并命中既有缓存。" }],
    });
    // Seed batch.protocol = 3 as an existing historical v3 batch before its first run,
    // and stop after 2 model calls using testLimits.calls = 2!
    const seeded = readBatch(fLegacy.root, bV3.id);
    seeded.protocol = 3;
    saveBatch(fLegacy.root, seeded);

    const run1Stats = { calls: 0, seenProtocols: [] as number[] };
    const interrupted = await (
      await startDrop(fLegacy.root, bV3.id, {}, { runAgent: makeAgent(run1Stats), testLimits: { calls: 2 } })
    ).done;
    expect(interrupted.state).toBe("failed");
    expect(interrupted.protocol).toBe(3);
    expect(run1Stats.calls).toBe(2);
    expect(new Set(run1Stats.seenProtocols)).toEqual(new Set([3]));
    const attemptJson = JSON.parse(
      readFileSync(join(fLegacy.root, `wiki/_jobs/drops/runs/${bV3.id}/0/attempt.json`), "utf8"),
    );
    expect(attemptJson.protocol).toBe(3);

    // Resume via retry: true WITHOUT newAttempt -> MUST stay protocol 3 AND reuse the 2 cached calls!
    const totalCallsNeeded = v4Stats.calls;
    const resumeStats = { calls: 0, seenProtocols: [] as number[] };
    const resumed = await (
      await startDrop(fLegacy.root, bV3.id, { retry: true }, { runAgent: makeAgent(resumeStats) })
    ).done;
    expect(resumed.state).toBe("review");
    expect(resumed.protocol).toBe(3);
    expect(resumed.generation).toBe(0);
    expect(new Set(resumeStats.seenProtocols)).toEqual(new Set([3]));
    // Zero re-paid calls for the 2 stages already cached before interruption!
    expect(resumeStats.calls).toBe(totalCallsNeeded - 2);
    const reviewV3 = readReview(fLegacy.root, resumed.reviewId!);
    expect(reviewV3.payload.drop?.protocol).toBe(3);
    expect(reviewV3.payload.drop?.receipt?.protocol).toBe(3);

    // 3. Explicit newAttempt: true on that v3 batch switches cleanly to protocol: 4 in generation 1!
    const upgradeStats = { calls: 0, seenProtocols: [] as number[] };
    const upgraded = await (
      await startDrop(fLegacy.root, bV3.id, { newAttempt: true }, { runAgent: makeAgent(upgradeStats) })
    ).done;
    expect(upgraded.state).toBe("review");
    expect(upgraded.generation).toBe(1);
    expect(upgraded.protocol).toBe(4);
    expect(new Set(upgradeStats.seenProtocols)).toEqual(new Set([4]));
    const approved = await approveReview(fLegacy.root, upgraded.reviewId!, { validate: () => [] });
    expect(approved.state).toBe("published");
  });

  it("passes previousOutput on stage repair and persists repairRounds across process restarts within a generation", async () => {
    const f = createDropFixture();
    const b = await acceptBatch(f.root, {
      key: "repair-persistence",
      items: [{ name: "broken.md", text: "用于验证自动修复携带上次失败输出以及跨重启持久化修复轮数。" }],
    });

    const observedRepairs: { repair?: string; previousOutput?: unknown }[] = [];
    let attemptCounter = 0;

    // Agent fails schema validation on drop-extract with distinct error details each round,
    // and stops via testLimits after 2 calls in Process 1 to simulate process restart!
    const failingExtractAgent: RunAgent = async (req) => {
      attemptCounter++;
      const p = JSON.parse(req.stdin);
      if (p.repair !== undefined || p.previousOutput !== undefined) {
        observedRepairs.push({ repair: p.repair, previousOutput: p.previousOutput });
      }
      return {
        id: req.id,
        ok: true,
        exitCode: 0,
        stderrTail: "",
        costUsd: 0,
        // Missing required fields (`quotes`, `conditions`, `topics`) with unique unrecognized key per call so seenFailures doesn't mask repairRounds!
        output: JSON.stringify({ [`wrongField_${attemptCounter}`]: "bad-attempt" }),
      };
    };

    // Process 1: runs initial call (#1) + repair round 1 (#2), then hits call limit = 2 and stops!
    const run1 = await (
      await startDrop(f.root, b.id, {}, { runAgent: failingExtractAgent, testLimits: { calls: 2 } })
    ).done;
    expect(run1.state).toBe("failed");
    expect(observedRepairs).toHaveLength(1);
    expect(observedRepairs[0]?.previousOutput).toBe(JSON.stringify({ wrongField_1: "bad-attempt" }));

    // Process 2 (simulating process restart via retry: true in same generation 0):
    // Only MAX_DROP_REPAIR_ROUNDS - 1 more repair rounds should execute before hitting MAX_DROP_REPAIR_ROUNDS (3)!
    const run2 = await (await startDrop(f.root, b.id, { retry: true }, { runAgent: failingExtractAgent }))
      .done;
    expect(run2.state).toBe("failed");
    expect(run2.error).toContain(`已自动修订 ${MAX_DROP_REPAIR_ROUNDS} 轮仍未通过`);
    // Total calls across BOTH restarts must equal 1 initial + MAX_DROP_REPAIR_ROUNDS (1 + 3 = 4), NOT 2 + 4 = 6!
    expect(attemptCounter).toBe(1 + MAX_DROP_REPAIR_ROUNDS);
    expect(observedRepairs.at(-1)?.previousOutput).toBe(
      JSON.stringify({ [`wrongField_${MAX_DROP_REPAIR_ROUNDS}`]: "bad-attempt" }),
    );

    // Explicit newAttempt: true increments generation and resets repairRounds cleanly!
    let fixed = false;
    const recoveringAgent: RunAgent = async (req) => {
      const p = JSON.parse(req.stdin);
      if (p.mode === "drop-extract" && !fixed) {
        fixed = true;
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({ wrongField: "needs-one-repair" }),
        };
      }
      if (p.mode === "drop-extract") {
        expect(p.previousOutput).toBe(JSON.stringify({ wrongField: "needs-one-repair" }));
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            summary: "修复成功",
            quotes: [p.materials[0].text],
            conditions: [],
            topics: [{ name: "测试", query: "测试" }],
          }),
        };
      }
      if (p.mode === "drop-discover") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            read: [],
            fetch: [],
            search: [],
            pages: [],
            question: "",
            report: "无需变更",
            done: true,
            outcome: { kind: "out-of-scope", reason: "仅测试", comparisons: [] },
          }),
        };
      }
      return {
        id: req.id,
        ok: true,
        exitCode: 0,
        stderrTail: "",
        costUsd: 0,
        output: JSON.stringify({ issues: [], contradictions: [], report: "ok" }),
      };
    };

    // Suppress unused import warning on atomicText while keeping helper ready if needed
    void atomicText;
    const recovered = await (
      await startDrop(f.root, b.id, { newAttempt: true }, { runAgent: recoveringAgent })
    ).done;
    expect(recovered.generation).toBe(1);
    expect(recovered.state).toBe("archived");
  });

  it("reuses self-contained legacy v3 generation cache, repair cache, and pending/publishing review recovery without duplicate model calls or payload mutation", async () => {
    const seedLegacyV3Batch = async (root: string, key: string, text: string) => {
      const b = await acceptBatch(root, { key, items: [{ name: "note.md", text }] });
      const stored = readBatch(root, b.id);
      stored.protocol = 3;
      saveBatch(root, stored);
      return b;
    };

    const makeAgent =
      (calls: string[]): RunAgent =>
      async (request) => {
        const p = JSON.parse(request.stdin);
        calls.push(p.mode ?? "(check)");
        let result: unknown;
        if (p.mode === "drop-extract" || p.mode === "drop-read") {
          result = {
            summary: "Durable cache",
            quotes: [p.materials[0].text],
            conditions: [],
            topics: [{ name: "cache", query: "cache" }],
          };
        } else if (p.mode === "drop-discover") {
          result = {
            read: [],
            fetch: [],
            search: [],
            pages: [
              {
                path: "sources/cache-note.md",
                reason: "New source",
                toc: { part: "references", section: "Fixture" },
                evidence: [p.notes[0].ref],
                comparisons: [],
              },
            ],
            question: "",
            report: "New source",
            done: true,
            outcome: { kind: "integrate", reason: "New source", comparisons: [] },
          };
        } else if (p.mode === "drop-generate") {
          result = {
            text: `---\nid: cache-note\ntitle: Cache note\ntype: source\nsummary: Durable cache\nsources: [${p.notes[0].ref}]\nevidence: I\nupdated: '2026-11-15'\n---\nDurable caching preserves version conditions.\n`,
            diagrams: [],
            revision: null,
          };
        } else {
          result = { issues: [], contradictions: [], report: "Verified fixture" };
        }
        return {
          id: request.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify(result),
        };
      };

    // Subcase A: Legacy v3 interrupted after drop-generate (4 calls) -> retry resumes WITHOUT calling drop-generate again
    const fGen = createDropFixture();
    const bGen = await seedLegacyV3Batch(
      fGen.root,
      "self-contained-v3-gen-cache",
      "A new reference explains durable caching and version conditions.",
    );
    const oldGenCalls: string[] = [];
    const newGenCalls: string[] = [];
    const firstGen = await (
      await startDrop(fGen.root, bGen.id, {}, { runAgent: makeAgent(oldGenCalls), testLimits: { calls: 4 } })
    ).done;
    expect(firstGen.state).toBe("failed");
    expect(firstGen.error).toContain("显式测试调用限额到达");
    expect(oldGenCalls).toEqual(["drop-extract", "drop-discover", "drop-check", "drop-generate"]);

    const resumedGen = await (
      await startDrop(fGen.root, bGen.id, { retry: true }, { runAgent: makeAgent(newGenCalls) })
    ).done;
    expect(resumedGen.state, resumedGen.error).toBe("review");
    expect(resumedGen.generation).toBe(0);
    expect(resumedGen.protocol).toBe(3);
    expect(newGenCalls).toEqual(["drop-check"]);
    expect(newGenCalls).not.toContain("drop-generate");

    // Subcase B: Legacy v3 failed-repair cache on drop-generate -> retry reuses repaired drop-generate cache
    const fRepair = createDropFixture();
    const bRepair = await seedLegacyV3Batch(
      fRepair.root,
      "self-contained-v3-repair-cache",
      "Repair cache compatibility under legacy v3.",
    );
    let legacyGenAttempts = 0;
    const oldRepairCalls: string[] = [];
    const legacyRepairAgent: RunAgent = async (req) => {
      const p = JSON.parse(req.stdin);
      oldRepairCalls.push(`${p.mode}:${p.repair ? "repair" : "initial"}`);
      if (p.mode === "drop-generate" && legacyGenAttempts++ === 0) {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({ broken: true }),
        };
      }
      return makeAgent([])(req);
    };
    const firstRepair = await (
      await startDrop(fRepair.root, bRepair.id, {}, { runAgent: legacyRepairAgent, testLimits: { calls: 5 } })
    ).done;
    expect(firstRepair.state).toBe("failed");
    expect(oldRepairCalls).toContain("drop-generate:repair");

    const newRepairCalls: string[] = [];
    const resumedRepair = await (
      await startDrop(fRepair.root, bRepair.id, { retry: true }, { runAgent: makeAgent(newRepairCalls) })
    ).done;
    expect(resumedRepair.state, resumedRepair.error).toBe("review");
    expect(resumedRepair.protocol).toBe(3);
    expect(newRepairCalls).toEqual(["drop-check"]);

    // Subcase C: Legacy v3 pending & publishing review recovery without payload byte mutation
    const fRev = createDropFixture();
    const bRev = await seedLegacyV3Batch(
      fRev.root,
      "self-contained-v3-review-recovery",
      "Pending and publishing review recovery under legacy v3.",
    );
    const completedLegacy = await (await startDrop(fRev.root, bRev.id, {}, { runAgent: makeAgent([]) })).done;
    expect(completedLegacy.state).toBe("review");
    const reviewFile = join(fRev.root, `wiki/_jobs/reviews/${completedLegacy.reviewId}.json`);
    const originalReviewBytes = readFileSync(reviewFile, "utf8");
    const originalPayloadDigest = digest(JSON.stringify(JSON.parse(originalReviewBytes).payload));

    const noOpCalls: string[] = [];
    const recoveredPending = await (
      await startDrop(fRev.root, bRev.id, {}, { runAgent: makeAgent(noOpCalls) })
    ).done;
    expect(recoveredPending.state).toBe("review");
    expect(noOpCalls).toEqual([]);
    expect(readFileSync(reviewFile, "utf8")).toBe(originalReviewBytes);

    const publishingRecord = JSON.parse(originalReviewBytes);
    publishingRecord.state = "publishing";
    writeFileSync(reviewFile, `${JSON.stringify(publishingRecord, null, 2)}\n`);
    const published = await approveReview(fRev.root, completedLegacy.reviewId!, { validate: () => [] });
    expect(published.state).toBe("published");
    expect(digest(JSON.stringify(published.payload))).toBe(originalPayloadDigest);
  });

  it("A1.1: seals and validates protocol-4 Drop receipts cleanly when workspace contains wiki/slices/*.yaml", async () => {
    const f = createDropFixture();
    f.write(
      "wiki/concepts/kv-cache.md",
      [
        "---",
        "id: kv-cache",
        "title: KV Cache",
        "type: concept",
        "summary: KV cache baseline concept.",
        "sources: [https://docs.vllm.ai/en/latest/]",
        "evidence: S",
        "relations:",
        "  - to: paged-attention",
        "    kind: builds-on",
        "    note: 按页管理注意力缓存",
        "verified: [releases/v0.34.0]",
        "updated: '2026-11-15'",
        "---",
        "## 核心机制",
        "",
        "KV Cache 保存历史注意力键值。",
        "",
        "## 对照源码",
        "",
        "- 基线入口 [S1]",
        "",
      ].join("\n"),
    );
    f.write(
      "wiki/concepts/paged-attention.md",
      [
        "---",
        "id: paged-attention",
        "title: PagedAttention",
        "type: concept",
        "summary: Paged attention block management.",
        "sources: [https://docs.vllm.ai/en/latest/]",
        "evidence: S",
        "relations:",
        "  - to: kv-cache",
        "    kind: alternative-to",
        "    note: 关联块表说明",
        "verified: [releases/v0.34.0]",
        "updated: '2026-11-15'",
        "---",
        "## 核心机制",
        "",
        "PagedAttention 将 KV Cache 拆成定长物理块。",
        "",
        "## 对照源码",
        "",
        "- 基线入口 [S1]",
        "",
      ].join("\n"),
    );
    f.write(
      "wiki/slices/kv-cache.yaml",
      [
        "pageId: kv-cache",
        "baseline: releases/v0.34.0",
        "versions:",
        "  - releases/v0.34.0",
        "  - main",
        "sources:",
        "  - https://docs.vllm.ai/en/latest/design/kv_cache.html",
        "matrix:",
        "  - aspect: 块管理",
        "    cells:",
        "      releases/v0.34.0: 按块分配 [S1]",
        "      main: 按块分配并扩展前缀缓存 [S1]",
        "",
      ].join("\n"),
    );
    const b = await acceptBatch(f.root, {
      key: "protocol-4-with-slice-baseline",
      items: [{ name: "note.md", text: "New independent note about KV cache monitoring." }],
    });
    const agent: RunAgent = async (req) => {
      const p = JSON.parse(req.stdin);
      let result: unknown;
      if (p.mode === "drop-extract" || p.mode === "drop-read") {
        result = {
          summary: "KV cache monitoring",
          quotes: [p.materials[0].text],
          conditions: [],
          topics: [{ name: "monitoring", query: "monitoring" }],
        };
      } else if (p.mode === "drop-discover") {
        result = {
          read: [],
          fetch: [],
          search: [],
          pages: [
            {
              path: "sources/kv-monitor-note.md",
              reason: "New monitoring note",
              toc: { part: "references", section: "Fixture" },
              evidence: [p.notes[0].ref],
              comparisons: [],
            },
          ],
          question: "",
          report: "New monitoring note",
          done: true,
          outcome: { kind: "integrate", reason: "New monitoring note", comparisons: [] },
        };
      } else if (p.mode === "drop-generate") {
        result = {
          text: `---\nid: kv-monitor-note\ntitle: KV Monitor Note\ntype: source\nsummary: Monitoring note\nsources: [${p.notes[0].ref}]\nevidence: I\nupdated: '2026-11-15'\n---\nMonitoring tracks KV cache pool utilization.\n`,
          diagrams: [],
          revision: null,
        };
      } else {
        result = { issues: [], contradictions: [], report: "Verified slice baseline" };
      }
      return {
        id: req.id,
        ok: true,
        exitCode: 0,
        stderrTail: "",
        costUsd: 0,
        output: JSON.stringify(result),
      };
    };

    const done = await (await startDrop(f.root, b.id, {}, { runAgent: agent })).done;
    expect(done.state, done.error).toBe("review");
    expect(done.protocol).toBe(4);
    const review = readReview(f.root, done.reviewId!);
    expect(review.payload.drop?.receipt).toBeDefined();
    expect(() => validateDropReceipt(f.root, review.payload.drop, review.payload.writes)).not.toThrow();
  });

  it("audits non-verbatim v4 page revisions in independent fact-disposition check, repairs semantic corruptions, and approves sealed receipts offline", async () => {
    const f = createDropFixture();
    f.write(
      "wiki/sources/existing.md",
      sourcePage(
        "existing",
        "https://docs.vllm.ai/en/latest/",
        "## 一句话\nRequests are handled one at a time.",
      ),
    );
    const b = await acceptBatch(f.root, {
      key: "v4-semantic-fact-check",
      items: [{ name: "update.md", text: "Sequential request execution details for v0.26." }],
    });

    let genRound = 0;
    let factChecks = 0;
    const agent: RunAgent = async (req) => {
      const p = JSON.parse(req.stdin);
      if (p.mode === "drop-extract" || p.mode === "drop-read") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            summary: "Sequential execution",
            quotes: [p.materials[0].text],
            conditions: [],
            topics: [{ name: "existing", query: "existing" }],
          }),
        };
      }
      if (p.mode === "drop-discover") {
        const alreadyRead = (p.read ?? []).some((r: { id: string }) => r.id === "existing");
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            read: alreadyRead ? [] : ["existing"],
            fetch: [],
            search: [],
            pages: alreadyRead
              ? [
                  {
                    path: "sources/existing.md",
                    reason: "Merge concise sequential explanation",
                    toc: { part: "references", section: "测试资料" },
                    evidence: [p.notes[0].ref],
                    comparisons: [
                      {
                        page: "existing",
                        quote: "Requests are handled one at a time.",
                        reason: "Preserve sequential behavior while tightening wording",
                      },
                    ],
                  },
                ]
              : [],
            question: "",
            report: "Update existing page",
            done: alreadyRead,
            outcome: { kind: "integrate", reason: "Update existing page", comparisons: [] },
          }),
        };
      }
      if (p.mode === "drop-generate") {
        genRound++;
        // Round 1 corrupts semantics ("concurrently"); Round 2 writes valid paraphrase ("Processing is sequential.")
        const sentence =
          genRound === 1 ? "Requests are scheduled concurrently." : "Processing is sequential.";
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            text: sourcePage(
              "existing",
              `https://docs.vllm.ai/en/latest/, ${p.notes[0].ref}`,
              `## 一句话\n${sentence}`,
            ),
            diagrams: [],
            revision: { id: "existing", kind: "editorial", reason: "Tighten sequential phrasing" },
          }),
        };
      }
      if (p.mode === "drop-fact-check") {
        factChecks++;
        const allText = p.materials.map((m: { text: string }) => m.text).join("\n");
        const corrupted = allText.includes("Requests are scheduled concurrently.");
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            verdicts: p.pendingFacts.map((item: { index: number }) =>
              corrupted
                ? {
                    index: item.index,
                    preserved: false,
                    reason:
                      "Candidate inverted one-at-a-time sequential execution into concurrent scheduling.",
                  }
                : {
                    index: item.index,
                    preserved: true,
                    outlet: "retained",
                    targetQuote: "Processing is sequential.",
                    reason: "Sequential processing preserves one-at-a-time semantics.",
                  },
            ),
            contradictions: [],
            report: corrupted ? "Rejected semantic inversion" : "Verified semantic equivalence",
          }),
        };
      }
      return {
        id: req.id,
        ok: true,
        exitCode: 0,
        stderrTail: "",
        costUsd: 0,
        output: JSON.stringify({ issues: [], contradictions: [], report: "ok" }),
      };
    };

    const done = await (await startDrop(f.root, b.id, {}, { runAgent: agent, validate: () => [] })).done;
    expect(done.state, done.error).toBe("review");
    expect(genRound).toBe(2);
    expect(factChecks).toBe(2);

    const review = readReview(f.root, done.reviewId!);
    expect(review.payload.drop?.protocol).toBe(4);
    const receipt = review.payload.drop!.receipt!;
    if (receipt.protocol !== 4) throw new Error("expected v4 receipt");
    expect(receipt.factDispositions).toHaveLength(1);
    expect(receipt.factDispositions[0]).toMatchObject({
      pageId: "existing",
      fact: "Requests are handled one at a time.",
      outlet: "retained",
      verification: "semantic-check",
      targetQuote: "Processing is sequential.",
      checkId: "fact-disposition:existing",
    });

    // Tampering with candidate text offline must fail validateDropReceipt without any model calls!
    const tamperedWrites = review.payload.writes.map((w) =>
      w.path === "wiki/sources/existing.md"
        ? { ...w, after: w.after!.replace("Processing is sequential.", "Processing is concurrent.") }
        : w,
    );
    expect(() =>
      validateDropReceipt(f.root, review.payload.drop, tamperedWrites, review.payload.decision.revisions),
    ).toThrow(/校验失败|hash/);

    // Offline approval succeeds with ZERO additional model calls!
    const callsBeforeApprove = factChecks;
    const approved = await approveReview(f.root, done.reviewId!, { validate: () => [] });
    expect(approved.state).toBe("published");
    expect(factChecks).toBe(callsBeforeApprove);
  });

  it("isolates per-source coverage repairs without cross-note clobbering and normalizes bare diagram fences in v4", async () => {
    const f = createDropFixture();
    const b = await acceptBatch(f.root, {
      key: "v4-two-source-coverage-repair",
      why: "保留用户原始收录理由不可要求改动",
      items: [
        { name: "source-a.md", text: "第一份资料说明混合注意力逐层卸载前缀回退。" },
        { name: "source-b.md", text: "第二份资料说明单组会话提交与撤销协议。" },
      ],
    });

    const seenDiscoverRepairs: Record<string, string | undefined> = {};
    let coverageRoundA = 0;
    let coverageRoundB = 0;

    const agent: RunAgent = async (req) => {
      const p = JSON.parse(req.stdin);
      if (p.mode === "drop-extract" || p.mode === "drop-read") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            summary: `摘要:${p.materials[0].text.slice(0, 8)}`,
            quotes: [p.materials[0].text],
            conditions: [],
            topics: [{ name: "mooncake", query: "mooncake" }],
          }),
        };
      }
      if (p.mode === "drop-discover") {
        const noteKey = p.notes.length === 1 ? p.notes[0].source.name : "final";
        if (p.repair) seenDiscoverRepairs[noteKey] = p.repair;
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            read: [],
            fetch: [],
            search: [],
            pages: [
              {
                path: "sources/combined-note.md",
                reason: p.repair ? `已按复核修订:${noteKey}` : `初稿计划:${noteKey}`,
                toc: { part: "references", section: "测试资料" },
                evidence: p.notes.map((n: { ref: string }) => n.ref),
                comparisons: [],
              },
            ],
            question: "",
            report: p.repair ? `修订完成:${noteKey}` : `初稿:${noteKey}`,
            done: true,
            outcome: { kind: "integrate", reason: "合并收录", comparisons: [] },
          }),
        };
      }
      if (p.mode === "drop-generate") {
        const diagYaml = [
          "layout: figure",
          "id: combined-note-layout",
          "caption: 测试分段图",
          "size: [600, 140]",
          "bars:",
          "  - at: [30, 30]",
          "    h: 40",
          "    scale: 60",
          "    segments:",
          "      - {value: 4, tone: kv, text: '段 A'}",
          "      - {value: 3, tone: control, text: '段 B'}",
        ].join("\n");
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            text: sourcePage(
              "combined-note",
              p.notes.map((n: { ref: string }) => n.ref).join(", "),
              "## 结构示意\n\n```wiki-diagram\ncombined-note-layout\n```\n\n正文说明两份资料的配合关系。",
            ),
            diagrams: [{ id: "combined-note-layout", yaml: diagYaml }],
            revision: null,
          }),
        };
      }
      if (typeof p.task?.id === "string" && p.task.id.startsWith("coverage:")) {
        expect(req.args.join(" ")).toContain(
          "why 字段是用户提交批次时的原始收录意图（只读输入，规划器无法修改 why 本身）",
        );
        const isFirstSource = p.task.id.includes(b.sources[0]!.parsed);
        if (isFirstSource && coverageRoundA++ === 0) {
          return {
            id: req.id,
            ok: true,
            exitCode: 0,
            stderrTail: "",
            costUsd: 0,
            output: JSON.stringify({ issues: ["源A覆盖需补充条件"], contradictions: [], report: "A待补" }),
          };
        }
        if (!isFirstSource && coverageRoundB++ === 0) {
          return {
            id: req.id,
            ok: true,
            exitCode: 0,
            stderrTail: "",
            costUsd: 0,
            output: JSON.stringify({ issues: ["源B覆盖需补充条件"], contradictions: [], report: "B待补" }),
          };
        }
      }
      if (p.phase === "final" && typeof p.task?.id === "string" && p.task.id.startsWith("page:")) {
        expect(req.args.join(" ")).toContain("候选页 frontmatter 中的 rawSources 与 toc 由宿主程序自动注入");
      }
      return {
        id: req.id,
        ok: true,
        exitCode: 0,
        stderrTail: "",
        costUsd: 0,
        output: JSON.stringify({ issues: [], contradictions: [], report: "ok" }),
      };
    };

    const done = await (await startDrop(f.root, b.id, {}, { runAgent: agent, validate: () => [] })).done;
    expect(done.state, done.error).toBe("review");
    expect(seenDiscoverRepairs["source-a.md"]).toContain("源A覆盖需补充条件");
    expect(seenDiscoverRepairs["source-a.md"]).not.toContain("源B覆盖需补充条件");
    expect(seenDiscoverRepairs["source-b.md"]).toContain("源B覆盖需补充条件");
    expect(seenDiscoverRepairs["source-b.md"]).not.toContain("源A覆盖需补充条件");
    const review = readReview(f.root, done.reviewId!);
    const pageWrite = review.payload.writes.find((w) => w.path === "wiki/sources/combined-note.md");
    expect(pageWrite?.after).toContain("```wiki-diagram\nfile: combined-note-layout\n```");
  });

  it("runs explicit relation checks before fuzzy name checks in v4 and skips duplicate name pairs already covered by relations", async () => {
    const f = createDropFixture();
    f.write(
      "wiki/concepts/kv-pool.md",
      `---\nid: kv-pool\ntitle: KV Pool\ntype: concept\nsummary: 共享外部缓存池\naliases: [Mooncake 缓存池]\nsources: [https://docs.vllm.ai/en/latest/]\nevidence: I\nupdated: '2026-11-15'\n---\n外部池按对象标识查找前缀。\n`,
    );
    f.write(
      "wiki/concepts/mooncake-connector.md",
      `---\nid: mooncake-connector\ntitle: Mooncake Connector\ntype: concept\nsummary: Mooncake 连接器\naliases: [Mooncake 传输连接器]\nsources: [https://docs.vllm.ai/en/latest/]\nevidence: I\nupdated: '2026-11-15'\n---\n连接器负责传输。\n`,
    );
    const b = await acceptBatch(f.root, {
      key: "v4-relation-before-name",
      items: [{ name: "hybrid.md", text: "Mooncake 混合缓存池按组提交并在公共边界恢复。" }],
    });

    const seenCheckIds: string[] = [];
    const agent: RunAgent = async (req) => {
      const p = JSON.parse(req.stdin);
      if (p.mode === "drop-extract" || p.mode === "drop-read") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            summary: "摘要",
            quotes: [p.materials[0].text],
            conditions: [],
            topics: [{ name: "kv-pool", query: "kv-pool" }],
          }),
        };
      }
      if (p.mode === "drop-discover") {
        const hasReadPool = (p.read ?? []).some((r: { id: string }) => r.id === "kv-pool");
        if (!hasReadPool) {
          return {
            id: req.id,
            ok: true,
            exitCode: 0,
            stderrTail: "",
            costUsd: 0,
            output: JSON.stringify({ request: { pages: ["kv-pool"] } }),
          };
        }
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            read: [],
            fetch: [],
            search: [],
            pages: [
              {
                path: "sources/mooncake-hybrid-pool.md",
                reason: "新增资料",
                toc: { part: "references", section: "测试资料" },
                evidence: [p.notes[0].ref],
                comparisons: [{ page: "kv-pool", quote: "外部池按对象标识查找前缀。", reason: "承接基础池" }],
              },
            ],
            question: "",
            report: "新增",
            done: true,
            outcome: { kind: "integrate", reason: "新增", comparisons: [] },
          }),
        };
      }
      if (p.mode === "drop-generate") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            text: `---\nid: mooncake-hybrid-pool\ntitle: Mooncake 缓存池扩展\naliases: [Mooncake 传输连接器扩展]\ntype: source\nsummary: 混合缓存池说明\nsources: [${p.notes[0].ref}]\nrelations:\n  - to: kv-pool\n    kind: builds-on\n    note: 基于外部池\nevidence: I\nupdated: '2026-11-28'\n---\n见 [KV Pool](../concepts/kv-pool.md)。\n`,
            diagrams: [],
            revision: null,
          }),
        };
      }
      if (typeof p.task?.id === "string") seenCheckIds.push(p.task.id);
      return {
        id: req.id,
        ok: true,
        exitCode: 0,
        stderrTail: "",
        costUsd: 0,
        output: JSON.stringify({ issues: [], contradictions: [], report: "ok" }),
      };
    };

    const done = await (await startDrop(f.root, b.id, {}, { runAgent: agent, validate: () => [] })).done;
    expect(done.state, done.error).toBe("review");
    const relIdx = seenCheckIds.findIndex((id) => id.startsWith("relation:kv-pool:mooncake-hybrid-pool"));
    const nameConnIdx = seenCheckIds.findIndex((id) =>
      id.startsWith("name:mooncake-hybrid-pool:mooncake-connector"),
    );
    expect(relIdx).toBeGreaterThanOrEqual(0);
    if (nameConnIdx >= 0) expect(relIdx).toBeLessThan(nameConnIdx);
    expect(seenCheckIds.some((id) => id.startsWith("name:mooncake-hybrid-pool:kv-pool"))).toBe(false);
  });

  it("down-slices wikiSearch pages below 3 items in tight v4 drop-check frames and preserves full 25-hit continuation", async () => {
    const f = createDropFixture();
    // Configure tight ~13.3 KiB input budget so 3 search items exceed the frame limit while 1-2 items fit
    f.write(
      "wiki/sync.config.json",
      JSON.stringify({
        contextWindowTokens: 32_963,
        outputReserveTokens: 8_192,
      }),
    );
    for (let i = 1; i <= 25; i += 1) {
      const pid = `paged-kv-node-${String(i).padStart(2, "0")}`;
      f.write(
        `wiki/concepts/${pid}.md`,
        `---\nid: ${pid}\ntitle: Paged KV Node ${i} Long Diagnostic Title For Budget Boundary\ntype: concept\nsummary: 缓存节点分页测试 ${i}\nsources: [https://docs.vllm.ai/en/latest/]\nevidence: I\nupdated: '2026-11-15'\n---\n共享检索关键词 mooncake_tight_budget_token 用于压测紧凑分页游标。\n`,
      );
    }
    const longSource = Array.from(
      { length: 76 },
      (_, idx) =>
        `Entry-${String(idx + 1).padStart(3, "0")} Mooncake block boundary spec ${"x".repeat(30)}\n`,
    ).join("");
    const b = await acceptBatch(f.root, {
      key: "v4-tight-search-pagination",
      items: [{ name: "tight-source.md", text: longSource }],
    });

    const collectedSearchIds: string[] = [];
    const seenPageSizes: number[] = [];
    let paginatedTaskDone = false;
    const agent: RunAgent = async (req) => {
      const p = JSON.parse(req.stdin);
      if (p.mode === "drop-extract" || p.mode === "drop-read") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            summary: "紧凑窗口分页摘要",
            quotes: [p.materials[0].text],
            conditions: [],
            topics: [{ name: "mooncake", query: "mooncake_tight_budget_token" }],
          }),
        };
      }
      if (p.mode === "drop-discover") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            read: [],
            fetch: [],
            search: [],
            pages: [
              {
                path: "sources/tight-note.md",
                reason: "新增紧凑预算资料页",
                toc: { part: "references", section: "测试资料" },
                evidence: [p.notes[0].ref],
                comparisons: [],
              },
            ],
            question: "",
            report: "新增",
            done: true,
            outcome: { kind: "integrate", reason: "新增", comparisons: [] },
          }),
        };
      }
      if (p.mode === "drop-generate") {
        const paddedBody = Array.from(
          { length: 59 },
          (_, idx) =>
            `Section-${String(idx + 1).padStart(3, "0")} Mooncake boundary detail ${"y".repeat(26)}`,
        ).join("\n");
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            text: sourcePage("tight-note", p.notes[0].ref, paddedBody),
            diagrams: [],
            revision: null,
          }),
        };
      }
      if (p.mode === "drop-edit") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({ edits: [], diagrams: [], revision: null }),
        };
      }
      if (
        p.mode === "drop-check" &&
        !paginatedTaskDone &&
        typeof p.task?.id === "string" &&
        p.task.id.startsWith("page:")
      ) {
        const searchRes = p.navigation?.searches?.[0] as
          | { items: { id: string }[]; next: string | null }
          | undefined;
        if (!searchRes) {
          return {
            id: req.id,
            ok: true,
            exitCode: 0,
            stderrTail: "",
            costUsd: 0,
            output: JSON.stringify({
              request: { wikiSearch: [{ query: "mooncake_tight_budget_token" }] },
            }),
          };
        }
        seenPageSizes.push(searchRes.items.length);
        for (const item of searchRes.items) collectedSearchIds.push(item.id);
        if (searchRes.next) {
          return {
            id: req.id,
            ok: true,
            exitCode: 0,
            stderrTail: "",
            costUsd: 0,
            output: JSON.stringify({
              request: { wikiSearch: [{ query: "mooncake_tight_budget_token", cursor: searchRes.next }] },
            }),
          };
        }
        paginatedTaskDone = true;
      }
      return {
        id: req.id,
        ok: true,
        exitCode: 0,
        stderrTail: "",
        costUsd: 0,
        output: JSON.stringify({ issues: [], contradictions: [], report: "ok" }),
      };
    };

    const done = await (await startDrop(f.root, b.id, {}, { runAgent: agent, validate: () => [] })).done;
    expect(done.state, done.error).toBe("review");
    expect(Math.min(...seenPageSizes)).toBeLessThan(3);
    expect(new Set(collectedSearchIds).size).toBe(25);
    expect(collectedSearchIds).toHaveLength(25);
  });

  it("preserves suggestion cursors, explicit inventory progress, and plan pagination in tight v4 drop-discover frames", async () => {
    const f = createDropFixture();
    f.write(
      "wiki/sync.config.json",
      JSON.stringify({
        contextWindowTokens: 35_566,
        outputReserveTokens: 8_192,
      }),
    );
    for (let i = 1; i <= 25; i += 1) {
      const pid = `disc-node-${String(i).padStart(2, "0")}`;
      f.write(
        `wiki/concepts/${pid}.md`,
        `---\nid: ${pid}\ntitle: Discovery Node ${i} Title For Cursor And Inventory Continuity\ntype: concept\nsummary: 发现阶段紧凑窗口连续游标测试 ${i}\nsources: [https://docs.vllm.ai/en/latest/]\nevidence: I\nupdated: '2026-11-15'\n---\n统一检索词 disc_tight_cursor_token 用于验证发现阶段建议游标与显式目录推进。\n`,
      );
    }
    const chunkA = Array.from(
      { length: 26 },
      (_, idx) => `ChunkA-${String(idx + 1).padStart(2, "0")} planning seed ${"p".repeat(36)}\n`,
    ).join("");
    const chunkB = Array.from(
      { length: 92 },
      (_, idx) => `ChunkB-${String(idx + 1).padStart(2, "0")} tight discover payload ${"q".repeat(52)}\n`,
    ).join("");
    const b = await acceptBatch(f.root, {
      key: "v4-tight-discover-plans-inv-sugg",
      items: [
        { name: "seed-plans.md", text: chunkA },
        { name: "tight-discover.md", text: chunkB },
      ],
    });

    const seenSuggestionIds: string[] = [];
    const seenPlanPaths: string[] = [];
    const seenInventoryIds: string[] = [];
    let discoverStage1Phase: "sugg" | "inv" | "plans" | "done" = "sugg";
    let pendingSearchCursor: string | null = null;
    let pendingInvCursor = 0;
    let pendingPlansCursor = 0;

    const agent: RunAgent = async (req) => {
      const p = JSON.parse(req.stdin);
      if (p.mode === "drop-extract" || p.mode === "drop-read") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            summary: "发现阶段紧凑分页测试",
            quotes: [p.materials[0].text],
            conditions: [],
            topics: [{ name: "disc", query: "disc_tight_cursor_token" }],
          }),
        };
      }
      if (p.mode === "drop-discover") {
        const isFirstNote = p.notes?.[0]?.source?.name === "seed-plans.md";
        if (isFirstNote) {
          return {
            id: req.id,
            ok: true,
            exitCode: 0,
            stderrTail: "",
            costUsd: 0,
            output: JSON.stringify({
              read: [],
              fetch: [],
              search: [],
              pages: Array.from({ length: 25 }, (_, i) => ({
                path: `sources/seed-plan-${String(i + 1).padStart(2, "0")}.md`,
                reason: `计划条目说明 ${i + 1} ${"r".repeat(60)}`,
                toc: { part: "references", section: "测试资料" },
                evidence: [p.notes[0].ref],
                comparisons: [],
              })),
              question: "",
              report: "生成 25 项前置计划",
              done: true,
              outcome: { kind: "integrate", reason: "新增前置计划", comparisons: [] },
            }),
          };
        }

        if (discoverStage1Phase === "sugg") {
          const searchBlock = p.navigation?.searches?.[0] as
            | { items: { id: string }[]; next: string | null }
            | undefined;
          if (!searchBlock) {
            const sugg = p.suggestions?.[0] as { items: { id: string }[]; next: string | null };
            for (const it of sugg.items) seenSuggestionIds.push(it.id);
            pendingSearchCursor = sugg.next;
          } else {
            for (const it of searchBlock.items) seenSuggestionIds.push(it.id);
            pendingSearchCursor = searchBlock.next;
          }
          if (pendingSearchCursor) {
            return {
              id: req.id,
              ok: true,
              exitCode: 0,
              stderrTail: "",
              costUsd: 0,
              output: JSON.stringify({
                request: {
                  wikiSearch: [{ query: "disc_tight_cursor_token", cursor: pendingSearchCursor }],
                },
              }),
            };
          }
          discoverStage1Phase = "inv";
          return {
            id: req.id,
            ok: true,
            exitCode: 0,
            stderrTail: "",
            costUsd: 0,
            output: JSON.stringify({ request: { inventory: 0 } }),
          };
        }

        if (discoverStage1Phase === "inv") {
          const invItems = (p.navigation?.inventory ?? []) as { id: string }[];
          expect(invItems.length).toBeGreaterThan(0);
          for (const it of invItems) seenInventoryIds.push(it.id);
          const invNext = p.navigation?.inventoryNext as number | null;
          if (typeof invNext === "number") {
            expect(invNext).toBeGreaterThan(pendingInvCursor);
            pendingInvCursor = invNext;
            return {
              id: req.id,
              ok: true,
              exitCode: 0,
              stderrTail: "",
              costUsd: 0,
              output: JSON.stringify({ request: { inventory: pendingInvCursor } }),
            };
          }
          discoverStage1Phase = "plans";
          return {
            id: req.id,
            ok: true,
            exitCode: 0,
            stderrTail: "",
            costUsd: 0,
            output: JSON.stringify({ request: { plans: 0 } }),
          };
        }

        if (discoverStage1Phase === "plans") {
          const planItems = (p.navigation?.plans ?? []) as { path: string }[];
          expect(planItems.length).toBeGreaterThan(0);
          for (const pl of planItems) seenPlanPaths.push(pl.path);
          const plansNext = p.navigation?.plansNext as number | null;
          if (typeof plansNext === "number") {
            expect(plansNext).toBeGreaterThan(pendingPlansCursor);
            pendingPlansCursor = plansNext;
            return {
              id: req.id,
              ok: true,
              exitCode: 0,
              stderrTail: "",
              costUsd: 0,
              output: JSON.stringify({ request: { plans: pendingPlansCursor } }),
            };
          }
          discoverStage1Phase = "done";
        }

        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            read: [],
            fetch: [],
            search: [],
            pages: [
              {
                path: "sources/seed-plan-01.md",
                reason: "合并到首项计划",
                toc: { part: "references", section: "测试资料" },
                evidence: [p.notes[0].ref],
                comparisons: [],
              },
            ],
            question: "",
            report: "完成第二段发现",
            done: true,
            outcome: { kind: "integrate", reason: "并入首项计划", comparisons: [] },
          }),
        };
      }
      if (p.mode === "drop-generate") {
        const pid = String(p.target.path).split("/").at(-1)!.replace(/\.md$/, "");
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            text: sourcePage(pid, p.target.evidence.join(", "), `内容说明 ${pid}`),
            diagrams: [],
            revision: null,
          }),
        };
      }
      if (p.mode === "drop-edit") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({ edits: [], diagrams: [], revision: null }),
        };
      }
      return {
        id: req.id,
        ok: true,
        exitCode: 0,
        stderrTail: "",
        costUsd: 0,
        output: JSON.stringify({ issues: [], contradictions: [], report: "ok" }),
      };
    };

    const done = await (await startDrop(f.root, b.id, {}, { runAgent: agent, validate: () => [] })).done;
    expect(done.state, done.error).toBe("review");
    expect(new Set(seenSuggestionIds).size).toBe(25);
    expect(seenSuggestionIds).toHaveLength(25);
    expect(new Set(seenPlanPaths).size).toBe(25);
    expect(seenPlanPaths).toHaveLength(25);
    expect(seenInventoryIds.length).toBeGreaterThanOrEqual(2);
  });

  it("advances explicit inventory cursor in tight 13,312-byte check & discover frames and allows round-1 inventory=0 cursor bootstrap", async () => {
    // Subcase A: 26 resources + ~12,100-byte required candidate page in drop-check at 13,312-byte stdin cap
    const fCheck = createDropFixture();
    fCheck.write(
      "wiki/sync.config.json",
      JSON.stringify({ contextWindowTokens: 32_963, outputReserveTokens: 8_192 }),
    );
    const bCheck = await acceptBatch(fCheck.root, {
      key: "v4-r9-tight-check-inv-26",
      items: [
        { name: "main-seed.md", text: "Primary seed item for 12k candidate check." },
        ...Array.from({ length: 24 }, (_, idx) => ({
          name: `aux-${String(idx + 1).padStart(2, "0")}.md`,
          text: `Aux item ${idx + 1} short body.`,
        })),
      ],
    });
    const seenCheckInv: string[] = [];
    let checkInvOffset = 0;
    let checkInvDone = false;
    const checkAgent: RunAgent = async (req) => {
      const p = JSON.parse(req.stdin);
      if (p.mode === "drop-extract" || p.mode === "drop-read") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            summary: `摘要:${p.materials[0].id}`,
            quotes: [String(p.materials[0].text).split("\n")[0]!],
            conditions: [],
            topics: [{ name: "r9", query: "r9" }],
          }),
        };
      }
      if (p.mode === "drop-discover") {
        const note = (p.notes as { ref: string; source?: { name?: string } }[])[0]!;
        const isMain = note.source?.name === "main-seed.md";
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            read: [],
            fetch: [],
            search: [],
            pages: isMain
              ? [
                  {
                    path: "sources/r9-inv-note.md",
                    reason: "收录 main-seed",
                    toc: { part: "references", section: "测试资料" },
                    evidence: [note.ref],
                    comparisons: [],
                  },
                ]
              : [],
            question: "",
            report: "ok",
            done: true,
            outcome: isMain
              ? { kind: "integrate", reason: "收录主条目", comparisons: [] }
              : { kind: "out-of-scope", reason: "辅助目录背景条目", comparisons: [] },
          }),
        };
      }
      if (p.mode === "drop-generate") {
        const pid = String(p.target.path).split("/").at(-1)!.replace(/\.md$/, "");
        const bodyText =
          pid === "r9-inv-note"
            ? Array.from(
                { length: 62 },
                (_, idx) => `BodyLine-${String(idx + 1).padStart(3, "0")} ${"x".repeat(86)}`,
              ).join("\n")
            : `辅助背景页面 ${pid}。`;
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            text: sourcePage(pid, p.target.evidence.join(", "), bodyText),
            diagrams: [],
            revision: null,
          }),
        };
      }
      if (p.mode === "drop-edit") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({ edits: [], diagrams: [], revision: null }),
        };
      }
      if (
        p.mode === "drop-check" &&
        !checkInvDone &&
        typeof p.task?.id === "string" &&
        p.task.id.startsWith("page:r9-inv-note:")
      ) {
        if (!("inventoryNext" in (p.navigation ?? {})) || (p.navigation?.inventory ?? []).length === 0) {
          return {
            id: req.id,
            ok: true,
            exitCode: 0,
            stderrTail: "",
            costUsd: 0,
            output: JSON.stringify({ request: { inventory: 0 } }),
          };
        }
        const invItems = (p.navigation?.inventory ?? []) as { id: string }[];
        expect(invItems.length).toBeGreaterThanOrEqual(1);
        for (const it of invItems) seenCheckInv.push(it.id);
        const next = p.navigation?.inventoryNext as number | null;
        if (typeof next === "number" && seenCheckInv.length < 4) {
          expect(next).toBeGreaterThan(checkInvOffset);
          checkInvOffset = next;
          return {
            id: req.id,
            ok: true,
            exitCode: 0,
            stderrTail: "",
            costUsd: 0,
            output: JSON.stringify({ request: { inventory: checkInvOffset } }),
          };
        }
        checkInvDone = true;
      }
      return {
        id: req.id,
        ok: true,
        exitCode: 0,
        stderrTail: "",
        costUsd: 0,
        output: JSON.stringify({ issues: [], contradictions: [], report: "ok" }),
      };
    };
    const doneCheck = await (
      await startDrop(fCheck.root, bCheck.id, {}, { runAgent: checkAgent, validate: () => [] })
    ).done;
    expect(doneCheck.state, doneCheck.error).toBe("review");
    expect(seenCheckInv.length).toBeGreaterThanOrEqual(4);

    // Subcase B: drop-discover with 26 resources: Round 0 (20 items without inventoryNext) -> request {inventory:0} delivers inventoryNext=20, and tight ~11,640-byte source advances inventory
    const fDisc = createDropFixture();
    fDisc.write(
      "wiki/sync.config.json",
      JSON.stringify({ contextWindowTokens: 35_566, outputReserveTokens: 8_192 }),
    );
    const src11k = Array.from(
      { length: 108 },
      (_, idx) => `DiscLine-${String(idx + 1).padStart(3, "0")} ${"y".repeat(88)}\n`,
    ).join("");
    const bDisc = await acceptBatch(fDisc.root, {
      key: "v4-r9-discover-inv-cursor-bootstrap",
      items: [
        {
          name: "small-first.md",
          text: "Short initial note so round-0 includes 20 inventory items without inventoryNext.",
        },
        { name: "tight-11k.md", text: src11k },
        ...Array.from({ length: 23 }, (_, idx) => ({
          name: `extra-${String(idx + 1).padStart(2, "0")}.md`,
          text: `Extra item ${idx + 1} short body.`,
        })),
      ],
    });
    let smallBootstrapped20 = false;
    let tightDiscInvSeen = 0;
    const discAgent: RunAgent = async (req) => {
      const p = JSON.parse(req.stdin);
      if (p.mode === "drop-extract" || p.mode === "drop-read") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            summary: `摘要:${p.materials[0].id}`,
            quotes: [String(p.materials[0].text).split("\n")[0]!],
            conditions: [],
            topics: [{ name: "r9", query: "r9" }],
          }),
        };
      }
      if (p.mode === "drop-discover") {
        const srcName = p.notes?.[0]?.source?.name;
        if (srcName === "small-first.md" && p.notes.length === 1 && !smallBootstrapped20) {
          if (p.navigation?.inventoryNext === undefined) {
            return {
              id: req.id,
              ok: true,
              exitCode: 0,
              stderrTail: "",
              costUsd: 0,
              output: JSON.stringify({ request: { inventory: 0 } }),
            };
          }
          expect(p.navigation?.inventoryNext).toBe(20);
          smallBootstrapped20 = true;
          return {
            id: req.id,
            ok: true,
            exitCode: 0,
            stderrTail: "",
            costUsd: 0,
            output: JSON.stringify({ request: { inventory: 20 } }),
          };
        }
        if (srcName === "tight-11k.md" && p.notes.length === 1 && tightDiscInvSeen < 2) {
          if (p.navigation?.inventoryNext === undefined || (p.navigation?.inventory ?? []).length === 0) {
            return {
              id: req.id,
              ok: true,
              exitCode: 0,
              stderrTail: "",
              costUsd: 0,
              output: JSON.stringify({ request: { inventory: 0 } }),
            };
          }
          const invItems = (p.navigation?.inventory ?? []) as { id: string }[];
          expect(invItems.length).toBeGreaterThanOrEqual(1);
          tightDiscInvSeen += invItems.length;
          if (tightDiscInvSeen < 2 && typeof p.navigation?.inventoryNext === "number") {
            return {
              id: req.id,
              ok: true,
              exitCode: 0,
              stderrTail: "",
              costUsd: 0,
              output: JSON.stringify({ request: { inventory: p.navigation.inventoryNext } }),
            };
          }
        }
        const note = (p.notes as { ref: string; source?: { name?: string } }[])[0]!;
        const isTight = note.source?.name === "tight-11k.md";
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            read: [],
            fetch: [],
            search: [],
            pages: isTight
              ? [
                  {
                    path: "sources/r9-disc-note.md",
                    reason: "收录 tight-11k",
                    toc: { part: "references", section: "测试资料" },
                    evidence: [note.ref],
                    comparisons: [],
                  },
                ]
              : [],
            question: "",
            report: "ok",
            done: true,
            outcome: isTight
              ? { kind: "integrate", reason: "收录紧预算主条目", comparisons: [] }
              : { kind: "out-of-scope", reason: "辅助目录背景条目", comparisons: [] },
          }),
        };
      }
      if (p.mode === "drop-generate") {
        const pid = String(p.target.path).split("/").at(-1)!.replace(/\.md$/, "");
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            text: sourcePage(pid, p.target.evidence.join(", "), `发现汇总正文 ${pid}。`),
            diagrams: [],
            revision: null,
          }),
        };
      }
      if (p.mode === "drop-edit") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({ edits: [], diagrams: [], revision: null }),
        };
      }
      return {
        id: req.id,
        ok: true,
        exitCode: 0,
        stderrTail: "",
        costUsd: 0,
        output: JSON.stringify({ issues: [], contradictions: [], report: "ok" }),
      };
    };
    const doneDisc = await (
      await startDrop(fDisc.root, bDisc.id, {}, { runAgent: discAgent, validate: () => [] })
    ).done;
    expect(doneDisc.state, doneDisc.error).toBe("review");
    expect(smallBootstrapped20).toBe(true);
    expect(tightDiscInvSeen).toBeGreaterThanOrEqual(2);

    // Subcase C (Round-10 P2-6): drop-discover with EXACTLY 20 resources delivers terminal inventoryNext=null on explicit {inventory:0}
    const fExact20 = createDropFixture();
    const bExact20 = await acceptBatch(fExact20.root, {
      key: "v4-r10-discover-exact-20-null-cursor",
      items: Array.from({ length: 20 }, (_, idx) => ({
        name: `exact20-${String(idx + 1).padStart(2, "0")}.md`,
        text: `Exact-20 item ${idx + 1} short body.`,
      })),
    });
    let sawTerminalNullOnExact20 = false;
    const exact20Agent: RunAgent = async (req) => {
      const p = JSON.parse(req.stdin);
      if (p.mode === "drop-extract" || p.mode === "drop-read") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            summary: `摘要:${p.materials[0].id}`,
            quotes: [String(p.materials[0].text).split("\n")[0]!],
            conditions: [],
            topics: [{ name: "r10", query: "r10" }],
          }),
        };
      }
      if (p.mode === "drop-discover") {
        const note = (p.notes as { ref: string; source?: { name?: string } }[])[0]!;
        const isFirst = note.source?.name === "exact20-01.md";
        if (isFirst && !sawTerminalNullOnExact20) {
          expect(p.navigation?.inventoryTotal).toBe(20);
          if (!("inventoryNext" in (p.navigation ?? {}))) {
            return {
              id: req.id,
              ok: true,
              exitCode: 0,
              stderrTail: "",
              costUsd: 0,
              output: JSON.stringify({ request: { inventory: 0 } }),
            };
          }
          expect(p.navigation?.inventoryNext).toBeNull();
          sawTerminalNullOnExact20 = true;
        }
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            read: [],
            fetch: [],
            search: [],
            pages: isFirst
              ? [
                  {
                    path: "sources/r10-exact20.md",
                    reason: "收录 exact20-01",
                    toc: { part: "references", section: "测试资料" },
                    evidence: [note.ref],
                    comparisons: [],
                  },
                ]
              : [],
            question: "",
            report: "ok",
            done: true,
            outcome: isFirst
              ? { kind: "integrate", reason: "收录首条", comparisons: [] }
              : { kind: "out-of-scope", reason: "辅助条目", comparisons: [] },
          }),
        };
      }
      if (p.mode === "drop-generate") {
        const pid = String(p.target.path).split("/").at(-1)!.replace(/\.md$/, "");
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({
            text: sourcePage(pid, p.target.evidence.join(", "), `正文 ${pid}。`),
            diagrams: [],
            revision: null,
          }),
        };
      }
      if (p.mode === "drop-edit") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          costUsd: 0,
          output: JSON.stringify({ edits: [], diagrams: [], revision: null }),
        };
      }
      return {
        id: req.id,
        ok: true,
        exitCode: 0,
        stderrTail: "",
        costUsd: 0,
        output: JSON.stringify({ issues: [], contradictions: [], report: "ok" }),
      };
    };
    const doneExact20 = await (
      await startDrop(fExact20.root, bExact20.id, {}, { runAgent: exact20Agent, validate: () => [] })
    ).done;
    expect(doneExact20.state, doneExact20.error).toBe("review");
    expect(sawTerminalNullOnExact20).toBe(true);
  });
});
