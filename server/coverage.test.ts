import { expect, it } from "vitest";
import { coverageSignals } from "./coverage";

it("records structured uncertainty independently of wording and recognizes ordinary Chinese abstention", () => {
  expect(
    coverageSignals('无法确定。\n<!-- wiki-coverage: {"satisfied":null,"reason":"版本材料不足"} -->', []).map(
      (s) => s.kind,
    ),
  ).toEqual(["agent-uncovered"]);
  expect(coverageSignals("现有材料不足，无法确定。", [])).toHaveLength(1);
  expect(coverageSignals("无法从已有资料判断这个版本是否支持。", [])).toHaveLength(1);
  expect(
    coverageSignals('资料充分。\n<!-- wiki-coverage: {"satisfied":true,"reason":"已读取所需页面"} -->', []),
  ).toEqual([]);
});

it("does not infer coverage from low scores, a normal answer or code examples", () => {
  expect(coverageSignals("默认值为 1，见 [A](sources/a.md)。", [])).toEqual([]);
  expect(coverageSignals("示例 `知识库里还没有`", [])).toEqual([]);
  // Round-5 P2-2 & Round-6 P2-5: Unreachable nested footnote or shadowed duplicate footnote must not emit agent-uncovered
  expect(coverageSignals("默认值为 1，见 [A](sources/a.md)。\n\n[^unused]: 现有材料不足", [])).toEqual([]);
  expect(
    coverageSignals(
      '默认值为 1，见 [A](sources/a.md)。\n\n[^unused]: 见 [^child]\n\n[^child]: 补充 <!-- wiki-coverage: {"satisfied":false,"reason":"隐藏"} -->',
      [],
    ),
  ).toEqual([]);
  expect(
    coverageSignals(
      '默认值为 1，见 [A](sources/a.md)。\n\n[^unused]: 见 [^child]\n\n[^child]: 补充\n    <!-- wiki-coverage: {"satisfied":false,"reason":"隐藏"} -->',
      [],
    ),
  ).toEqual([]);
  expect(
    coverageSignals(
      '默认值为 1，见 [A](sources/a.md)。[^a]\n\n[^a]: 第一处定义。\n\n[^a]: 被遮蔽的第二处定义 <!-- wiki-coverage: {"satisfied":false,"reason":"隐藏"} -->',
      [],
    ),
  ).toEqual([]);
  expect(
    coverageSignals(
      '默认值为 1，见 [A](sources/a.md)。[^a]\n\n[^a]: 第一处定义。\n\n[^a]: 被遮蔽的第二处定义\n    <!-- wiki-coverage: {"satisfied":false,"reason":"隐藏"} -->',
      [],
    ),
  ).toEqual([]);
  // Round-7 P2-3: Unused footnote nested inside blockquote under a reachable footnote must stay hidden, while a directly referenced child nested under an unused parent must emit
  expect(
    coverageSignals(
      '默认值为 1，见 [A](sources/a.md)。[^a]\n\n[^a]: outer\n\n    > [^unused]: hidden <!-- wiki-coverage: {"satisfied":false,"reason":"隐藏"} -->',
      [],
    ),
  ).toEqual([]);
  expect(
    coverageSignals(
      '默认值为 1，见 [A](sources/a.md)。[^child]\n\n[^unused]: outer\n\n    [^child]: shown <!-- wiki-coverage: {"satisfied":false,"reason":"子注显式缺失"} -->',
      [],
    ).map((s) => s.kind),
  ).toEqual(["agent-uncovered"]);
  // Round-8 P2-7: HTML-escaped entity example in visible prose must NOT be treated as a hidden coverage comment
  expect(
    coverageSignals(
      '默认值为 1，见 [A](sources/a.md)。示例：&lt;!-- wiki-coverage: {"satisfied":false,"reason":"example"} --&gt;',
      [],
    ),
  ).toEqual([]);
});
it("records model-declared absence and web attempts with distinct, conservative reasons", () => {
  const signals = coverageSignals("知识库里还没有这一条。", [
    { name: "Read", target: "sources/a.md" },
    { name: "WebFetch", target: "https://docs.vllm.ai/" },
    { name: "WebFetch", target: "https://docs.vllm.ai/" },
    { name: "WebSearch", target: "chunk_config documentation" },
  ]);
  expect(signals.map((signal) => signal.kind)).toEqual(["agent-uncovered", "web-attempt", "web-attempt"]);
  expect(signals[1]!.reason).toContain("未核实访问成功");
});
