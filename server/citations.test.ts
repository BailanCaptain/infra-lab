import { expect, it } from "vitest";
import { answerCitationGuide, checkAnswerCitations } from "./citations";

const page = (id: string, body: string) => ({
  file: `sources/${id}.md`,
  text: `---\nid: ${id}\ntitle: ${id}\ntype: source\nsummary: 示例\nsources: [https://docs.vllm.ai/en/latest/]\nevidence: S\nupdated: '2026-09-15'\n---\n## 一句话\n${body}\n`,
});
const pages = [page("a", "默认开启 [S1]。"), page("b", "默认关闭 [S1]。")];

it("offers only copyable citations that the production checker accepts for the exact page", () => {
  const inputs = [...pages, page("c", "推断 [I]。示例 `[C1]`，无效来源 [S2]。")];
  const guide = answerCitationGuide(inputs);
  expect(guide).toEqual([
    { pageLink: "[a](sources/a.md)", sourceLinks: ["[S1](sources/a.md)"] },
    { pageLink: "[b](sources/b.md)", sourceLinks: ["[S1](sources/b.md)"] },
    { pageLink: "[c](sources/c.md)", sourceLinks: [] },
  ]);
  for (const entry of guide)
    for (const link of [entry.pageLink, ...entry.sourceLinks])
      expect(checkAnswerCitations(`材料说明。${link}`, inputs).cited).toBe(true);
});

it("keeps equal source numbers attached to separate pages without claiming semantic truth", () => {
  expect(checkAnswerCitations("A 开启 [S1](sources/a.md)，B 关闭 [S1](sources/b.md)。", pages).cited).toBe(
    true,
  );
  // Same valid citation structure, deliberately false claim: this is NOT a semantic judge.
  expect(checkAnswerCitations("A 关闭 [S1](sources/a.md)。", pages).cited).toBe(true);
});
it.each(["sources/a.md", "../sources/a.md", "#/wiki/a"])("accepts the existing page route %s", (href) => {
  expect(checkAnswerCitations(`默认开启 [S1](${href})。`, pages).cited).toBe(true);
});
it.each(["sources/a.md#一句话", "../sources/a.md#%E4%B8%80", "#/wiki/a#一句话"])(
  "accepts section citations without weakening snapshot ownership: %s",
  (href) => {
    expect(checkAnswerCitations(`默认开启 [S1](${href})。`, pages).cited).toBe(true);
    expect(checkAnswerCitations(`默认开启 [A](${href.replace("/a", "/unknown")})。`, pages).cited).toBe(
      false,
    );
    expect(checkAnswerCitations(`默认开启 [S2](${href})。`, pages).cited).toBe(false);
    expect(checkAnswerCitations(`默认开启。\`[A](${href})\``, pages).cited).toBe(false);
  },
);
it.each(["0", "2", "999999999999999999999999"])("rejects out-of-range source %s", (index) => {
  expect(checkAnswerCitations(`默认开启 [S${index}](sources/a.md)。`, pages)).toMatchObject({
    cited: false,
    reason: expect.stringContaining("条来源"),
  });
});
it("cannot borrow a marker from another page or from code examples", () => {
  expect(checkAnswerCitations("开启 [C1](sources/b.md)。", [page("a", "实现 [C1]。"), ...pages]).cited).toBe(
    false,
  );
  expect(checkAnswerCitations("开启 [S1](sources/a.md)。", [page("a", "示例 `[S1]`。")]).cited).toBe(false);
  expect(checkAnswerCitations("开启 [S1](sources/a.md)。", [page("a", "```md\n[S1]\n```")]).cited).toBe(
    false,
  );
});
it("keeps code samples, honest abstention and explicitly inferred answers usable", () => {
  expect(checkAnswerCitations("例子 `[C99]`，见 [A](sources/a.md)。", pages).cited).toBe(true);
  expect(checkAnswerCitations("归档推断 [I]，见 [A](sources/a.md)。", pages).cited).toBe(true);
  expect(checkAnswerCitations("据此推导 [D]，见 [A](sources/a.md)。", pages).cited).toBe(true);
  expect(checkAnswerCitations("知识库里还没有这一条。", pages).selfDeclaredUncovered).toBe(true);
});

it("recognizes the actual Chinese absence statement from the version baseline without accepting bare evidence marks", () => {
  const answer =
    "知识库内没有任何页面涉及 `profiling_chunk_config`，预检索到的候选页与该问题无关。" +
    "在当前知识快照中，尚无证据支持比较两个版本的配置解析行为。";
  expect(checkAnswerCitations(answer, pages)).toMatchObject({
    cited: true,
    selfDeclaredUncovered: true,
  });
  expect(checkAnswerCitations(`${answer} 默认开启 [C1]。`, pages)).toMatchObject({ cited: false });
  expect(checkAnswerCitations("该配置在两个版本中都保留 need_timing=true。", pages)).toMatchObject({
    cited: false,
    selfDeclaredUncovered: false,
  });
});

it("P1-2, P1-3 & P2-12: rejects unpunctuated assertions and 4-space indented code blocks while accepting versioned questions, reference links, and legacyIds", () => {
  const tpPage = {
    file: "concepts/tensor-parallel.md",
    text: "---\nid: tensor-parallel\ntitle: Tensor Parallel\ntype: concept\nsummary: 张量并行\nsources: [https://docs.vllm.ai/en/latest/]\nevidence: S\nupdated: '2026-09-15'\n---\n## 一句话\n张量分片 [S1]。\n",
  };
  const hcclPage = {
    file: "concepts/hccl-buffer.md",
    text: "---\nid: hccl-buffer\nlegacyIds: [gap-a5164fe10fa9184412f8]\ntitle: HCCL Buffer\ntype: concept\nsummary: 通信缓冲\nsources: [https://docs.vllm.ai/en/latest/]\nevidence: C\nupdated: '2026-09-15'\n---\n## 一句话\n通信域显存缓冲 [C1]。\n",
  };

  // P1-2: Unpunctuated assertion fails; clarification question with version dot passes
  expect(checkAnswerCitations("TP 将一个张量分片", [])).toMatchObject({ cited: false });
  expect(checkAnswerCitations("What does v0.34 mean?", [])).toMatchObject({
    cited: true,
    selfDeclaredUncovered: false,
  });

  // P1-3: 4-space indented code block renders as <pre><code> in ChatMarkdown (0 links) and must fail
  expect(
    checkAnswerCitations("TP 将一个张量分片。\n\n    [TP](concepts/tensor-parallel.md)", [tpPage]),
  ).toMatchObject({ cited: false });

  // P1-3: Reference-style link renders as <a> in ChatMarkdown and must pass (including numbered evidence marks)
  expect(
    checkAnswerCitations("TP 将一个张量分片。[TP][tp-ref]\n\n[tp-ref]: concepts/tensor-parallel.md", [
      tpPage,
    ]),
  ).toMatchObject({ cited: true, selfDeclaredUncovered: false });
  expect(
    checkAnswerCitations("张量分片 [S1][tp-ref]。\n\n[tp-ref]: concepts/tensor-parallel.md", [tpPage]),
  ).toMatchObject({ cited: true, selfDeclaredUncovered: false });

  // P2-12: Declared legacyIds pass hash-route citation validation
  expect(
    checkAnswerCitations("通信域显存缓冲 [C1](#/wiki/gap-a5164fe10fa9184412f8#一句话)。", [hcclPage]),
  ).toMatchObject({ cited: true, selfDeclaredUncovered: false });

  // Round-2 P1: Unreferenced footnote definition renders zero links in ChatMarkdown and must fail,
  // whereas a referenced footnote definition renders the link and passes
  expect(
    checkAnswerCitations("TP shards tensors.\n\n[^source]: [TP](concepts/tensor-parallel.md)", [tpPage]),
  ).toMatchObject({ cited: false });
  expect(
    checkAnswerCitations("TP shards tensors.[^source]\n\n[^source]: [TP](concepts/tensor-parallel.md)", [
      tpPage,
    ]),
  ).toMatchObject({ cited: true, selfDeclaredUncovered: false });

  // Round-2 P1: Ellipsis before trailing question & HTML comment hiding NOT_INDEXED_RE must fail
  expect(checkAnswerCitations("TP shards tensors… What version do you use?", [])).toMatchObject({
    cited: false,
  });
  expect(checkAnswerCitations("TP shards tensors... What version do you use?", [])).toMatchObject({
    cited: false,
  });
  expect(checkAnswerCitations("TP shards tensors. <!-- 尚未收录 -->", [])).toMatchObject({
    cited: false,
    selfDeclaredUncovered: false,
  });
  expect(checkAnswerCitations("What version do you use?", [])).toMatchObject({
    cited: true,
    selfDeclaredUncovered: false,
  });

  // Round-2 P2: Markdown <url> angle brackets and link titles on numbered citations must pass
  const baselinePage = {
    file: "sources/v034-release-baseline.md",
    text: "---\nid: v034-release-baseline\ntitle: Baseline\ntype: source\nsummary: 基线\nsources: [https://a, https://b, https://c]\nevidence: C\nupdated: '2026-09-15'\n---\n## 一句话\n基线说明 [C3]。\n",
  };
  expect(
    checkAnswerCitations("基线说明 [C3](<sources/v034-release-baseline.md>)。", [baselinePage]),
  ).toMatchObject({ cited: true, selfDeclaredUncovered: false });
  expect(
    checkAnswerCitations('基线说明 [C3](sources/v034-release-baseline.md "v0.34.0 baseline")。', [
      baselinePage,
    ]),
  ).toMatchObject({ cited: true, selfDeclaredUncovered: false });

  // Round-3 P1-3: Definition inside unused footnote still shadows later [r] in remarkRehype -> renders example.org, zero wiki links
  expect(
    checkAnswerCitations(
      "TP shards tensors. [source][r]\n\n[^unused]: Note.\n\n    [r]: https://example.org/\n\n[r]: concepts/tensor-parallel.md",
      [tpPage],
    ),
  ).toMatchObject({ cited: false });

  // Round-3 P1-4: Duplicate footnote definition renders only the first definition -> zero wiki links
  expect(
    checkAnswerCitations(
      "TP shards tensors.[^a]\n\n[^a]: First footnote.\n\n[^a]: [TP](concepts/tensor-parallel.md)",
      [tpPage],
    ),
  ).toMatchObject({ cited: false });

  // Round-3 P2-5: Nested footnote definition rendered by remarkRehype -> TP wiki link is visible and passes
  expect(
    checkAnswerCitations(
      "TP shards tensors.[^a]\n\n[^a]: See note.[^b]\n\n    [^b]: [TP](concepts/tensor-parallel.md)",
      [tpPage],
    ),
  ).toMatchObject({ cited: true, selfDeclaredUncovered: false });

  // Round-3 P1-5: Invisible link definition title or anchor title must never grant selfDeclaredUncovered abstention
  expect(
    checkAnswerCitations('TP shards tensors.\n\n[unused]: https://example.org "尚未收录"', []),
  ).toMatchObject({ cited: false, selfDeclaredUncovered: false });
  expect(checkAnswerCitations('TP shards tensors. [ext](https://example.org "尚未收录")', [])).toMatchObject({
    cited: false,
    selfDeclaredUncovered: false,
  });

  // Round-4 P1-3: Direct list-item assertion before nested blockquote question must require citation
  expect(checkAnswerCitations("- TP always helps.\n  > Which version?", [])).toMatchObject({
    cited: false,
    selfDeclaredUncovered: false,
  });

  // Round-4 P1-4: Unused footnote on a source page must neither authorize [S1] nor appear in answerCitationGuide
  const unusedFnSource = {
    file: "sources/a.md",
    text: [
      "---",
      "id: a",
      "title: Source A",
      "type: source",
      "summary: Test source.",
      "sources: [https://docs.vllm.ai/en/latest/]",
      "evidence: S",
      "updated: '2026-11-28'",
      "---",
      "",
      "Visible body.",
      "",
      "[^unused]: Hidden [S1].",
    ].join("\n"),
  };
  expect(checkAnswerCitations("Statement. [S1](sources/a.md)", [unusedFnSource])).toMatchObject({
    cited: false,
  });
  expect(answerCitationGuide([unusedFnSource])[0]?.sourceLinks ?? []).toEqual([]);
});
