import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  classifyPin,
  clearPythonSymbolCache,
  extractPythonSymbols,
  extractPythonSymbolsForBlob,
  loadExcludeManifest,
  rebasePinsInText,
  runWikiRebasePinsCli,
} from "../wiki-rebase-pins";
import { wikiFixture } from "./test-fixture";

const fixtures: ReturnType<typeof wikiFixture>[] = [];
afterEach(() => {
  for (const f of fixtures.splice(0)) f.cleanup();
  clearPythonSymbolCache();
});

const OLD_PY = [
  "DEFAULT_TIMEOUT: int = 60", // L1
  "", // L2
  "class Scheduler:", // L3
  "    @staticmethod", // L4
  "    @cache_result", // L5
  "    def schedule(self, batch):", // L6
  "        step = 1", // L7
  "        budget = batch.limit", // L8
  "        if budget <= 0:", // L9
  "            return []", // L10
  "        return batch.items[:budget]", // L11
  "", // L12
  "    async def fetch_remote(self, key: str):", // L13
  "        return await self.client.get(key)", // L14
  "", // L15
  "def legacy_helper(x):", // L16
  "    return x + 1", // L17
  "", // L18
  "def dup_block(flag):", // L19
  "    if flag:", // L20
  "        x = 1", // L21
  "        return x", // L22
  "    else:", // L23
  "        x = 1", // L24
  "        return x", // L25
].join("\n");

const NEW_PY = [
  "# Banner comment shifts everything down", // L1
  "# Line 2", // L2
  "# Line 3", // L3
  "DEFAULT_TIMEOUT: int = 60", // L4
  "", // L5
  "class Scheduler:", // L6
  "    def newly_inserted(self):", // L7
  "        return True", // L8
  "", // L9
  "    @staticmethod", // L10
  "    @cache_result", // L11
  "    def schedule(self, batch):", // L12
  "        step = 1", // L13
  "        budget = batch.limit", // L14
  "        if budget <= 0:", // L15
  "            return []", // L16
  "        return batch.items[:budget]", // L17
  "", // L18
  "    async def fetch_remote(self, key: str):", // L19
  "        return await self.client.get_with_retry(key)", // L20
  "", // L21
  "def dup_block(flag):", // L22
  "    if flag:", // L23
  "        x = 1", // L24
  "        return x", // L25
  "    else:", // L26
  "        x = 1", // L27
  "        return x", // L28
].join("\n");

describe("wiki-rebase-pins Python AST symbol-anchored rebaser", () => {
  it("extracts stacked decorators, AsyncFunctionDef, nested Class.method, and module AnnAssign spans", () => {
    const syms = extractPythonSymbols(OLD_PY);
    expect(syms).toContainEqual({
      qualname: "DEFAULT_TIMEOUT",
      kind: "assign",
      startLine: 1,
      endLine: 1,
    });
    expect(syms).toContainEqual({
      qualname: "Scheduler.schedule",
      kind: "function",
      startLine: 4,
      endLine: 11,
    });
    expect(syms).toContainEqual({
      qualname: "Scheduler.fetch_remote",
      kind: "async_function",
      startLine: 13,
      endLine: 14,
    });
  });

  it("classifies unchanged, moved-unique (including partial-method subrange), changed-body, ambiguous, and deleted", () => {
    // unchanged (same lines, same text)
    const unchanged = classifyPin("vllm@aaaaaaaa:sched.py#L1-L1", OLD_PY, OLD_PY);
    expect(unchanged).toMatchObject({
      status: "unchanged",
      newStart: 1,
      newEnd: 1,
      symbol: "DEFAULT_TIMEOUT",
    });

    // moved-unique on partial-method subrange inside Scheduler.schedule (keeps exact 3-line subrange, doesn't expand to whole class!)
    const movedSubrange = classifyPin("vllm@aaaaaaaa:sched.py#L8-L10", OLD_PY, NEW_PY);
    expect(movedSubrange).toMatchObject({
      status: "moved-unique",
      newStart: 14,
      newEnd: 16,
      symbol: "Scheduler.schedule",
      symbolNewStart: 10,
      symbolNewEnd: 17,
    });

    // moved-unique on module AnnAssign
    const movedAssign = classifyPin("vllm@aaaaaaaa:sched.py#L1-L1", OLD_PY, NEW_PY);
    expect(movedAssign).toMatchObject({
      status: "moved-unique",
      newStart: 4,
      newEnd: 4,
      symbol: "DEFAULT_TIMEOUT",
    });

    // changed-body inside async def
    const changed = classifyPin("vllm@aaaaaaaa:sched.py#L13-L14", OLD_PY, NEW_PY);
    expect(changed).toMatchObject({
      status: "changed-body",
      symbol: "Scheduler.fetch_remote",
      symbolNewStart: 19,
      symbolNewEnd: 20,
    });

    // ambiguous (repeated identical 2-line slice inside dup_block)
    const ambiguous = classifyPin("vllm@aaaaaaaa:sched.py#L21-L22", OLD_PY, NEW_PY);
    expect(ambiguous).toMatchObject({
      status: "ambiguous",
      symbol: "dup_block",
    });

    // deleted symbol
    const deletedSym = classifyPin("vllm@aaaaaaaa:sched.py#L16-L17", OLD_PY, NEW_PY);
    expect(deletedSym).toMatchObject({
      status: "deleted",
      symbol: "legacy_helper",
    });

    // deleted file
    const deletedFile = classifyPin("vllm@aaaaaaaa:gone.py#L1-L3", OLD_PY, null);
    expect(deletedFile).toMatchObject({ status: "deleted" });
  });

  it("supports non-Python deterministic block fallback and --apply only rewrites unchanged & moved-unique", () => {
    const oldMd = "# Guide\n\nAlpha line\nBeta line\n";
    const newMd = "# Guide\n\nIntro\n\nAlpha line\nBeta line\n";
    const mdMoved = classifyPin("vllm@aaaaaaaa:docs/guide.md#L3-L4", oldMd, newMd);
    expect(mdMoved).toMatchObject({ status: "moved-unique", newStart: 5, newEnd: 6 });

    const blobs: Record<string, string | null> = {
      "vllm@aaaaaaaa11111111111111111111111111111111:sched.py": OLD_PY,
      "vllm@bbbbbbbb22222222222222222222222222222222:sched.py": NEW_PY,
      "vllm@aaaaaaaa11111111111111111111111111111111:same.py": OLD_PY,
      "vllm@bbbbbbbb22222222222222222222222222222222:same.py": OLD_PY,
    };
    const readBlob = (repo: string, sha: string, path: string) => blobs[`${repo}@${sha}:${path}`] ?? null;

    const doc = [
      "sources:",
      "  - 'vllm@aaaaaaaa:same.py#L1-L1'",
      "  - 'vllm@aaaaaaaa:sched.py#L8-L10'",
      "  - 'vllm@aaaaaaaa:sched.py#L13-L14'",
      "  - 'vllm@aaaaaaaa:sched.py#L21-L22'",
      "  - 'vllm@aaaaaaaa:sched.py#L16-L17'",
    ].join("\n");

    const dry = rebasePinsInText(doc, {
      repo: "vllm",
      fromSha: "aaaaaaaa11111111111111111111111111111111",
      toSha: "bbbbbbbb22222222222222222222222222222222",
      readBlob,
      apply: false,
    });
    expect(dry.nextText).toBe(doc);
    expect(dry.decisions.map((d) => d.status)).toEqual([
      "unchanged",
      "moved-unique",
      "changed-body",
      "ambiguous",
      "deleted",
    ]);

    const applied = rebasePinsInText(doc, {
      repo: "vllm",
      fromSha: "aaaaaaaa11111111111111111111111111111111",
      toSha: "bbbbbbbb22222222222222222222222222222222",
      readBlob,
      apply: true,
    });
    expect(applied.rewrittenCount).toBe(2);
    // unchanged & moved-unique rewritten
    expect(applied.nextText).toContain("'vllm@bbbbbbbb:same.py#L1-L1'");
    expect(applied.nextText).toContain("'vllm@bbbbbbbb:sched.py#L14-L16'");
    // changed-body, ambiguous, deleted MUST stay untouched for human review!
    expect(applied.nextText).toContain("'vllm@aaaaaaaa:sched.py#L13-L14'");
    expect(applied.nextText).toContain("'vllm@aaaaaaaa:sched.py#L21-L22'");
    expect(applied.nextText).toContain("'vllm@aaaaaaaa:sched.py#L16-L17'");
  });

  it("never rebinds a deleted Python function to an unrelated function and fails closed on SyntaxError or reversed range", () => {
    const oldSrc = "def a():\n    return 0\n\ndef b():\n    return 0\n";
    const newSrc = "def b():\n    return 0\n";
    // Even though `return 0` exists uniquely inside `def b()`, `def a` disappeared -> MUST be deleted, NEVER moved-unique!
    const deletedRebind = classifyPin("vllm@aaaaaaaa:mod.py#L2-L2", oldSrc, newSrc);
    expect(deletedRebind).toMatchObject({ status: "deleted", symbol: "a" });

    // SyntaxError in target Python fails closed as ambiguous (never falls through as empty AST)
    const brokenPy = "def a(:\n    return 0\n";
    const syntaxFail = classifyPin("vllm@aaaaaaaa:mod.py#L1-L2", oldSrc, brokenPy);
    expect(syntaxFail.status).toBe("ambiguous");

    // Reversed line range #L4-L2 rejected as deleted
    const reversed = classifyPin("vllm@aaaaaaaa:mod.py#L4-L2", oldSrc, oldSrc);
    expect(reversed.status).toBe("deleted");

    // Trailing newline does not create a phantom extra line (matches audit.ts sourceLines)
    const trailingNl = "x = 1\ny = 2\n";
    expect(classifyPin("vllm@aaaaaaaa:mod.py#L1-L3", trailingNl, trailingNl).status).toBe("deleted");
    expect(classifyPin("vllm@aaaaaaaa:mod.py#L1-L2", trailingNl, trailingNl).status).toBe("unchanged");

    // Conditional def inside if/try/with is extracted and deleted cleanly without rebinding
    const condOld = "if USE_FAST:\n    def add_tensor():\n        return 0\n\ndef other():\n    return 0\n";
    const condNew = "def other():\n    return 0\n";
    expect(extractPythonSymbols(condOld)).toContainEqual({
      qualname: "add_tensor",
      kind: "function",
      startLine: 2,
      endLine: 3,
    });
    expect(classifyPin("vllm@aaaaaaaa:kv_cache_utils.py#L3-L3", condOld, condNew)).toMatchObject({
      status: "deleted",
      symbol: "add_tensor",
    });
  });

  it("memoizes extractPythonSymbolsForBlob and requires explicit --repo/--from-sha/--to-sha with --exclude immutability verification", () => {
    const f = wikiFixture();
    fixtures.push(f);
    f.write("repo/vllm_ascend/demo.py", OLD_PY);
    const oldSha = f.commit("old");
    f.write("repo/vllm_ascend/demo.py", NEW_PY);
    const newSha = f.commit("new");
    const repoDir = join(f.root, "repo");

    // Memoization test: repeated calls return identical cached symbol array reference
    const first = extractPythonSymbolsForBlob(repoDir, oldSha, "vllm_ascend/demo.py");
    const second = extractPythonSymbolsForBlob(repoDir, oldSha, "vllm_ascend/demo.py");
    expect(second).toBe(first);

    // Explicit flag enforcement
    expect(
      runWikiRebasePinsCli(["--report"], { root: f.root, repoRoots: { "vllm-ascend": repoDir } }).status,
    ).toBe(1);
    expect(
      runWikiRebasePinsCli(["--repo", "vllm-ascend", "--from", oldSha, "--to", newSha], {
        root: f.root,
        repoRoots: { "vllm-ascend": repoDir },
      }).status,
    ).toBe(1);

    // Write normal page, Exception C page, and protected measured diagram
    const oldShort = oldSha.slice(0, 8);
    const newShort = newSha.slice(0, 8);
    const conceptRaw = `sources:\n  - vllm-ascend@${oldShort}:vllm_ascend/demo.py#L8-L10\n`;
    const excCRaw = `sources:\n  - vllm-ascend@${oldShort}:vllm_ascend/demo.py#L8-L10\n`;
    const diagRaw = `pins:\n  - source: vllm-ascend@${oldShort}:vllm_ascend/demo.py#L8-L10\n`;
    f.write("wiki/concepts/normal.md", conceptRaw);
    f.write("wiki/sources/ascend-910b3-measured-baseline.md", excCRaw);
    f.write("wiki/diagrams/measured-910b3.yaml", diagRaw);
    f.write(
      "exclude.json",
      JSON.stringify({
        protectedFiles: ["wiki/diagrams/measured-910b3.yaml", "sources/ascend-910b3-measured-baseline.md"],
      }),
    );

    expect(loadExcludeManifest(join(f.root, "exclude.json"))).toEqual([
      "diagrams/measured-910b3.yaml",
      "sources/ascend-910b3-measured-baseline.md",
    ]);

    const res = runWikiRebasePinsCli(
      [
        "--apply",
        "--repo",
        "vllm-ascend",
        "--from-sha",
        oldSha,
        "--to-sha",
        newSha,
        "--exclude",
        "exclude.json",
        "--json",
      ],
      { root: f.root, repoRoots: { "vllm-ascend": repoDir } },
    );
    expect(res.status, res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      excludedFiles: string[];
      protectedVerifiedCount: number;
      counts: Record<string, number>;
    };
    expect(parsed.excludedFiles).toEqual([
      "diagrams/measured-910b3.yaml",
      "sources/ascend-910b3-measured-baseline.md",
    ]);
    expect(parsed.protectedVerifiedCount).toBe(2);
    expect(parsed.counts["moved-unique"]).toBe(1);

    // Normal page rebased; Exception C & excluded measured diagram strictly untouched!
    expect(readFileSync(join(f.root, "wiki/concepts/normal.md"), "utf8")).toContain(
      `vllm-ascend@${newShort}:vllm_ascend/demo.py#L14-L16`,
    );
    expect(readFileSync(join(f.root, "wiki/sources/ascend-910b3-measured-baseline.md"), "utf8")).toBe(
      excCRaw,
    );
    expect(readFileSync(join(f.root, "wiki/diagrams/measured-910b3.yaml"), "utf8")).toBe(diagRaw);

    // Fail closed if --exclude references a non-existent path
    f.write("bad-exclude.json", JSON.stringify(["sources/typo-file.md"]));
    const badRes = runWikiRebasePinsCli(
      [
        "--report",
        "--repo",
        "vllm-ascend",
        "--from-sha",
        oldSha,
        "--to-sha",
        newSha,
        "--exclude",
        "bad-exclude.json",
      ],
      { root: f.root, repoRoots: { "vllm-ascend": repoDir } },
    );
    expect(badRes.status).toBe(1);
    expect(badRes.stderr).toContain("typo-file.md");

    // P1-02: --apply without --exclude, empty [], invalid [{}], unknown flags, and dot/slash/case alias bypasses
    expect(
      runWikiRebasePinsCli(["--apply", "--repo", "vllm-ascend", "--from-sha", oldSha, "--to-sha", newSha], {
        root: f.root,
        repoRoots: { "vllm-ascend": repoDir },
      }).status,
    ).toBe(1);
    f.write("empty-exclude.json", "[]");
    expect(() => loadExcludeManifest(join(f.root, "empty-exclude.json"))).toThrow(/不能为空/);
    f.write("invalid-obj-exclude.json", "[{}]");
    expect(() => loadExcludeManifest(join(f.root, "invalid-obj-exclude.json"))).toThrow(/缺少有效/);
    expect(
      runWikiRebasePinsCli(
        ["--report", "--repo", "vllm-ascend", "--from-sha", oldSha, "--to-sha", newSha, "--bogus=1"],
        { root: f.root, repoRoots: { "vllm-ascend": repoDir } },
      ).status,
    ).toBe(1);

    // P1-02 + P1-04 + P3-02: alias normalization (`diagrams/./...`, uppercase SHA) + skip generated params/*.md
    const paramRaw = [
      `sources:`,
      `  - vllm-ascend@${oldShort}:vllm_ascend/demo.py#L8-L10`,
      `## 参数定义（自动生成）`,
      `demo.py:8`,
    ].join("\n");
    f.write("wiki/params/generated-param.md", paramRaw);
    f.write("alias-exclude.json", JSON.stringify(["diagrams/./measured-910b3.yaml"]));
    const aliasRes = runWikiRebasePinsCli(
      [
        "--apply",
        "--repo=vllm-ascend",
        `--from-sha=${oldSha.toUpperCase()}`,
        `--to-sha=${newSha.toUpperCase()}`,
        "--exclude=alias-exclude.json",
        "--json",
      ],
      { root: f.root, repoRoots: { "vllm-ascend": repoDir } },
    );
    expect(aliasRes.status, aliasRes.stderr).toBe(0);
    const aliasParsed = JSON.parse(aliasRes.stdout) as { skippedGeneratedParams: string[] };
    expect(aliasParsed.skippedGeneratedParams).toContain("params/generated-param.md");
    expect(readFileSync(join(f.root, "wiki/params/generated-param.md"), "utf8")).toBe(paramRaw);
    expect(readFileSync(join(f.root, "wiki/diagrams/measured-910b3.yaml"), "utf8")).toBe(diagRaw);
  });
});
