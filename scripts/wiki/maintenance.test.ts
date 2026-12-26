import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { listGaps, recordGapObservation } from "./gap-ledger";
import { patrolFindings } from "./maintenance";
import { loadPages } from "./pages";
import { enqueueTask, listTasks, runTask } from "./queue";
import { wikiFixture } from "./test-fixture";

const page = (id: string, body: string, source = "https://github.com/vllm-project/vllm-ascend/issues/1") =>
  `---\nid: ${id}\ntitle: ${id}\ntype: source\nsummary: 说明\nsources: [${source}]\nevidence: I\nupdated: '2026-01-01'\n---\n## 一句话\n\n${body}\n`;

it("marks gap awaiting-assessment at threshold without auto-enqueuing background tasks and never retries explicit queue tasks implicitly", async () => {
  const f = wikiFixture();
  try {
    for (let i = 0; i < 4; i++)
      await recordGapObservation(f.root, {
        eventId: randomUUID(),
        question: "missing term",
        contextQuestions: [],
        revision: "a".repeat(64),
        candidates: [],
        signals: [{ kind: "agent-uncovered", reason: "uncovered" }],
      });
    const gaps = listGaps(f.root);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ state: "awaiting-assessment", count: 4 });
    expect(existsSync(join(f.root, "wiki/_jobs/queue"))).toBe(false);
    expect(listTasks(f.root)).toEqual([]);

    const explicit = await enqueueTask(f.root, { kind: "gap", key: gaps[0]!.key });
    const task = await runTask(f.root, explicit.id, async () => ({
      state: "needs-material",
      result: { classification: "missing-knowledge" },
    }));
    expect(task.attempts).toBe(1);
    await expect(
      runTask(f.root, task.id, async () => {
        throw new Error("must not run");
      }),
    ).rejects.toThrow(/显式重试/);
  } finally {
    f.cleanup();
  }
});

it("checks source and documentation changes against tracked tips, never age alone", () => {
  const f = wikiFixture();
  try {
    f.write("repo/vllm_ascend/a.py", "old");
    f.write("repo/docs/source/guide.md", "old");
    const old = f.commit("old");
    f.write("repo/vllm_ascend/a.py", "new");
    f.write("repo/docs/source/guide.md", "new");
    const tip = f.commit("new");
    f.git(["update-ref", "refs/remotes/origin/main", tip]);
    f.write("wiki/sources/a.md", page("a", "[broken](missing.md)", `r@${old}:vllm_ascend/a.py#L1`));
    f.write("wiki/sources/b.md", page("b", "document", `r@${old}:docs/source/guide.md#L1`));
    const seeds = {
      repos: { r: { url: "https://example.test", path: "repo", refs: { main: old } } },
      features: [],
    };
    const pages = loadPages(join(f.root, "wiki")).pages;
    const findings = patrolFindings(pages, seeds, f.root, "2026-09-15", 30);
    expect(findings.filter((p) => p.rule === "source-changed")).toHaveLength(2);
    expect(findings.some((p) => p.message.includes(tip) && p.message.includes(old))).toBe(true);
    expect(findings.some((p) => p.message.includes("missing.md"))).toBe(true);
    f.git(["update-ref", "refs/remotes/origin/main", old]);
    expect(
      patrolFindings(pages, seeds, f.root, "2026-09-15", 30).some((p) => p.rule === "source-changed"),
    ).toBe(false);
  } finally {
    f.cleanup();
  }
});

it("reports a link that leaves wiki/ as a finding and keeps patrolling instead of throwing", () => {
  const f = wikiFixture();
  try {
    f.write("docs/mainline/02-forward.md", "# 底稿");
    f.write(
      "wiki/sources/a.md",
      page("a", "[底稿](../../docs/mainline/02-forward.md#13-x) [broken](missing.md)"),
    );
    const pages = loadPages(join(f.root, "wiki")).pages;
    const findings = patrolFindings(pages, { repos: {}, features: [] }, f.root, "2026-09-15", 30);
    expect(findings).toContainEqual({
      file: "sources/a.md",
      rule: "link-outside-wiki",
      message: expect.stringContaining("../docs/mainline/02-forward.md"),
    });
    expect(findings.some((p) => p.message.includes("missing.md"))).toBe(true);
  } finally {
    f.cleanup();
  }
});
