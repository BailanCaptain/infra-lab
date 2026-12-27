import { describe, expect, it } from "vitest";
import { classifyPin, extractPythonSymbols, rebasePinsInText } from "../wiki-rebase-pins";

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
});
