/**
 * 知识页正文的 markdown 管线。阅读页只从这里取插件，单测也按这一份渲染，
 * 测到的就是读者看到的。
 */
import type { Options } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { rehypeLegacyAnchors, remarkHeadingIds } from "./anchors";
import { remarkEvidenceMarks } from "./evidenceMarks";
import { inlineRawSourceHref } from "./schema";

export type MarkdownLinkAstNode = {
  type: string;
  url?: string;
  identifier?: string;
  children?: MarkdownLinkAstNode[];
};

/**
 * CommonMark §4.7 / mdast-util-definitions：同名引用标识以文档中第一条 definition 为准。
 * remark-parse 已完成 CommonMark 空白折叠与 Unicode case-folding，统一按大写键首条落表。
 */
export function collectFirstMarkdownDefinitions(root: MarkdownLinkAstNode): Map<string, MarkdownLinkAstNode> {
  const definitions = new Map<string, MarkdownLinkAstNode>();
  const walk = (node: MarkdownLinkAstNode) => {
    if (node.type === "definition" && typeof node.identifier === "string" && typeof node.url === "string") {
      const key = node.identifier.toUpperCase();
      if (key && !definitions.has(key)) definitions.set(key, node);
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);
  return definitions;
}

export function collectResolvedMarkdownLinkUrls(root: MarkdownLinkAstNode): string[] {
  const definitions = collectFirstMarkdownDefinitions(root);
  const urls: string[] = [];
  const walk = (node: MarkdownLinkAstNode) => {
    if (node.type === "link" && typeof node.url === "string") {
      urls.push(node.url);
    } else if (node.type === "linkReference" && typeof node.identifier === "string") {
      const def = definitions.get(node.identifier.toUpperCase());
      if (def && typeof def.url === "string") urls.push(def.url);
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);
  return urls;
}

/**
 * ReactMarkdown 的默认 urlTransform 只放行常见网络协议与相对路径，会把 `raw:sha256-...` 清空成 `""`。
 * 在共享 remark 管线里预先按白名单校验并改写成静态相对路径 `./wiki-raw/...`；
 * 非法 `raw:` 或被首条定义遮蔽的后续重复 `raw:` 定义直接置空，其它协议原样交给 ReactMarkdown 默认安全过滤。
 */
export function remarkRewriteRawLinks() {
  return (root: MarkdownLinkAstNode) => {
    const firstDefs = new Set(collectFirstMarkdownDefinitions(root).values());
    const walk = (node: MarkdownLinkAstNode) => {
      if (
        node.type === "link" &&
        typeof node.url === "string" &&
        (node.url.startsWith("raw:") || node.url.startsWith("../raw/"))
      ) {
        node.url = inlineRawSourceHref(node.url) ?? "";
      } else if (
        node.type === "definition" &&
        typeof node.url === "string" &&
        (node.url.startsWith("raw:") || node.url.startsWith("../raw/"))
      ) {
        node.url = firstDefs.has(node) ? (inlineRawSourceHref(node.url) ?? "") : "";
      }
      for (const child of node.children ?? []) walk(child);
    };
    walk(root);
  };
}

export const WIKI_REMARK_SYNTAX_PLUGINS: NonNullable<Options["remarkPlugins"]> = [
  remarkGfm,
  remarkMath,
  remarkCjkFriendly,
];

/** 标题 id 排在证据角标之前：`## 标题 [C3]` 的锚点按作者写下的文字算，和 GitHub 一致 */
export const WIKI_REMARK_PLUGINS: Options["remarkPlugins"] = [
  ...WIKI_REMARK_SYNTAX_PLUGINS,
  remarkHeadingIds,
  remarkEvidenceMarks,
  remarkRewriteRawLinks,
];

const SEPARATORS = "/_-.";

/**
 * 行内代码里可以断行的位置：`/`、`_`、`-`、`.` 之后。
 * 连写的分隔符（`--flag`、`__init__`）不断，两边都是数字的（`0.85`、`2026-09-27`）不断。
 *
 * 以前表格单元格用 `overflow-wrap: anywhere`，它把每个字符都算成断点，
 * 表格按最小内容宽度分列时 `--tensor-parallel-size` 会从单词中间断开。
 */
export function codeBreakPoints(text: string): number[] {
  const out: number[] = [];
  for (let i = 1; i < text.length - 1; i++) {
    const c = text[i] ?? "";
    const prev = text[i - 1] ?? "";
    const next = text[i + 1] ?? "";
    if (!SEPARATORS.includes(c) || SEPARATORS.includes(prev) || SEPARATORS.includes(next)) continue;
    if (/\d/.test(prev) && /\d/.test(next)) continue;
    out.push(i + 1);
  }
  return out;
}

export type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

const WBR: HastNode = { type: "element", tagName: "wbr", properties: {}, children: [] };

/**
 * 浏览器自己也会在一串分隔符末尾的 `-`、`/` 后面断行：`--quantization` 断成 `--` 和
 * `quantization`，`https://` 断在 `//` 后面。codeBreakPoints 不在这些位置断，所以含这种
 * 连写的一段整段不断（.wiki-nobr）。其余的段不包：包了 nowrap，超长的哈希在手机上就没法兜底断开。
 */
const BROWSER_ONLY_BREAK = /[/_.-][-/][^/_.-]/;

function segment(text: string): HastNode {
  if (!BROWSER_ONLY_BREAK.test(text)) return { type: "text", value: text };
  return span("wiki-nobr", [{ type: "text", value: text }]);
}

/**
 * 不超过这么多个字符的行内代码连同其中的空格整段不断行（`8 - 2 = 6`、`--data-parallel-size-local 1`）。
 * 断开只会碎成「8 -」「2 = 6」、参数名一行取值一行这种两截，放得下就不该断。
 */
const CODE_WHOLE_MAX = 30;

/**
 * 单个标识符（中间没有空白）不超过这么多个字符就整个不断（`vllm-ascend@db701c1f`、
 * `num_speculative_tokens`）：40 个等宽字符在正文里约 310px，手机的正文栏也放得下，
 * 放得下的名字从中间断开只会让人读错。更长的（带行号的源码位置）才在 codeBreakPoints 处插 <wbr>，
 * 包一层 .wiki-code-long，由 wiki.css 决定它在一行放得下时也不断。
 *
 * 以前是「不短于 20 个字符就插 <wbr>」，`vllm-` 与 `ascend@db701c1f` 常被拆在两行。
 */
const WORD_WHOLE_MAX = 40;

const charCount = (text: string) => [...text].length;

function span(className: string, children: HastNode[]): HastNode {
  return { type: "element", tagName: "span", properties: { className: [className] }, children };
}

/** 长代码里的标识符：浏览器会在 `-`、`/` 后面自己断，带这两个字符的整段包 nowrap */
function wholeWord(word: string): HastNode {
  if (!/[-/]/.test(word)) return { type: "text", value: word };
  return span("wiki-nobr", [{ type: "text", value: word }]);
}

/** 超长标识符：只在 codeBreakPoints 处插 <wbr> */
function longWord(word: string): HastNode {
  const cuts = [0, ...codeBreakPoints(word), word.length];
  const kids: HastNode[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    if (i > 0) kids.push({ ...WBR });
    kids.push(segment(word.slice(cuts[i], cuts[i + 1])));
  }
  return span("wiki-code-long", kids);
}

function withBreaks(node: HastNode): HastNode[] {
  if (node.type !== "text" || !node.value) return [node];
  const out: HastNode[] = [];
  const push = (n: HastNode) => {
    const last = out[out.length - 1];
    if (n.type === "text" && last?.type === "text") last.value = `${last.value ?? ""}${n.value ?? ""}`;
    else out.push(n);
  };
  // 空白照常可断，逐词处理
  for (const word of node.value.split(/(\s+)/)) {
    if (!word) continue;
    if (/^\s+$/.test(word)) push({ type: "text", value: word });
    else push(charCount(word) <= WORD_WHOLE_MAX ? wholeWord(word) : longWord(word));
  }
  return out;
}

export function textOf(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textOf).join("");
}

function addClass(node: HastNode, name: string): void {
  const props = node.properties ?? {};
  const cls = Array.isArray(props.className) ? props.className : [];
  node.properties = { ...props, className: [...cls, name] };
}

/** 行内代码：短的、单个不太长的标识符整段不断（加 .wiki-nobr，文字原样），其余逐词按上面的规则处理 */
function breakInlineCode(code: HastNode): void {
  const text = textOf(code);
  const n = charCount(text);
  if (n <= CODE_WHOLE_MAX || (n <= WORD_WHOLE_MAX && !/\s/.test(text))) {
    addClass(code, "wiki-nobr");
    return;
  }
  code.children = (code.children ?? []).flatMap(withBreaks);
}

/**
 * 正文里的专名：字母数字之间夹 `-`、`.`、`_` 的连写，如 `GLM-5.3-Flash`、`vllm-ascend`。
 * 浏览器默认在连字符后断行，读者会看到「认识 GLM-」换行「5.3-Flash」。
 *
 * 只挡短的：太长的标识符（配置键名那种）包上 nowrap 之后，窄栏里会整个顶出屏幕。
 */
const PROPER_NOUN = /[A-Za-z0-9]+(?:[-._][A-Za-z0-9]+)+/g;
const PROPER_NOUN_MAX = 20;

function withNounGuards(node: HastNode): HastNode[] {
  if (node.type !== "text" || !node.value) return [node];
  const value = node.value;
  const out: HastNode[] = [];
  let last = 0;
  PROPER_NOUN.lastIndex = 0;
  let m = PROPER_NOUN.exec(value);
  while (m) {
    const word = m[0];
    if (word.length <= PROPER_NOUN_MAX) {
      if (m.index > last) out.push({ type: "text", value: value.slice(last, m.index) });
      out.push({
        type: "element",
        tagName: "span",
        properties: { className: ["wiki-nobr"] },
        children: [{ type: "text", value: word }],
      });
      last = m.index + word.length;
    }
    m = PROPER_NOUN.exec(value);
  }
  if (out.length === 0) return [node];
  if (last < value.length) out.push({ type: "text", value: value.slice(last) });
  return out;
}

function hasClass(node: HastNode, name: string): boolean {
  const cls = node.properties?.className;
  return Array.isArray(cls) && cls.includes(name);
}

function isKatexSubtree(node: HastNode): boolean {
  return node.tagName === "math" || hasClass(node, "katex") || hasClass(node, "katex-display");
}

/**
 * 标记独占一整段的数学公式段落（例如单行 `$$...$$` 被 remark-math 解析为 `<p><span class="katex">`），
 * 避免 CSS `:only-child` 误匹配「正文文本 + 1 个行内公式」段落导致整段突破正文栏宽。
 */
export function rehypeStandaloneMath() {
  const walk = (node: HastNode) => {
    if (node.type === "element" && node.tagName === "p") {
      const meaningful = (node.children ?? []).filter(
        (c) => !(c.type === "text" && /^\s*$/.test(c.value ?? "")),
      );
      if (
        meaningful.length === 1 &&
        meaningful[0]?.type === "element" &&
        (hasClass(meaningful[0], "katex") || hasClass(meaningful[0], "katex-display"))
      ) {
        if (!node.properties) node.properties = {};
        const props = node.properties;
        const existing = Array.isArray(props.className)
          ? props.className
          : typeof props.className === "string"
            ? props.className.split(/\s+/).filter(Boolean)
            : [];
        if (!existing.includes("wiki-math-block")) {
          props.className = [...existing, "wiki-math-block"];
        }
      }
      return;
    }
    for (const child of node.children ?? []) walk(child);
  };
  return walk;
}

/** 这些元素里的文字不动：代码自有 withBreaks 的规则，公式、脚本等不需要 */
const SKIP_NOUN_GUARD = new Set(["pre", "code", "script", "style", "math"]);

/**
 * 中文顿号/逗号/分号/冒号后紧跟以 `-` 开头的行内代码或专名（如 `` `--headless`、`--data-parallel-start-rank` ``）时，
 * Unicode UAX #14 的 LB21（`× HY`）会禁止在连字符前折行，把前一个标点和后面的长参数粘成不可拆的一整串。
 * 在标点之后补一个 `<wbr>`，恢复标点后的正常断行机会，既不改变复制文本，也不破坏标点禁则。
 */
function withPunctHyphenBreaks(nodes: HastNode[]): HastNode[] {
  const out: HastNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const cur = nodes[i]!;
    out.push(cur);
    const next = nodes[i + 1];
    if (
      cur.type === "text" &&
      /[、，；：]$/.test(cur.value ?? "") &&
      next?.type === "element" &&
      (next.tagName === "code" || hasClass(next, "wiki-nobr")) &&
      textOf(next).startsWith("-")
    ) {
      out.push({ ...WBR });
    }
  }
  return out;
}

/**
 * 行内代码只在 codeBreakPoints 处断行（插 `<wbr>`，复制出来的文字不变），短的整段不断；
 * 正文里的专名整体不断。代码块（pre 里的）与 KaTeX 公式子树两者都不动。
 */
export function rehypeCodeBreaks() {
  const walk = (node: HastNode) => {
    if (node.type === "element" && (SKIP_NOUN_GUARD.has(node.tagName ?? "") || isKatexSubtree(node))) {
      if (node.tagName === "code") breakInlineCode(node);
      return;
    }
    const kids = node.children ?? [];
    for (const child of kids) walk(child);
    if (kids.some((c) => c.type === "text")) {
      node.children = withPunctHyphenBreaks(kids.flatMap(withNounGuards));
    }
  };
  return walk;
}

/**
 * 东亚宽字符：谚文字母、CJK 标点与部首、假名、汉字（含扩展 A 与兼容区）、彝文、谚文音节、竖排与全角形式，
 * 以及汉字扩展 B 起的增补平面。正文里占一个汉字宽，等宽排版里占两个半角格。
 * 码位写在字符串里：写成正则字面量时 biome 会把 \u 转义换成字符本身，其中有看不见的谚文填充符。
 */
const WIDE_CHAR = new RegExp(
  "[\\u1100-\\u115f\\u2e80-\\u303e\\u3041-\\u33ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\ua000-\\ua4cf" +
    "\\uac00-\\ud7a3\\uf900-\\ufaff\\ufe30-\\ufe4f\\uff00-\\uff60\\uffe0-\\uffe6\\u{20000}-\\u{3fffd}]",
  "u",
);

/** 排出来有几个汉字宽：宽字符算 1，其余（拉丁字母、数字、空格、半角标点）算半个 */
function hanWidth(text: string): number {
  return [...text].reduce((w, c) => w + (WIDE_CHAR.test(c) ? 1 : 0.5), 0);
}

/**
 * 表格首列多是行标签（「router 打分」「Q、K、V 投影」）。表按内容分列宽时，首列常被后面的长句
 * 挤到最小宽度，短标签断成「router 打 / 分」。首列里排得下这么多个汉字宽的格子标 is-label，
 * 由 wiki.css 让它整格不折行；更长的首列格在那里给一个最小宽度，两三行排完，不被挤成一字一行。
 *
 * 按宽度而不是字数算：「总 attention 头数不能被 TP 整除」有 23 个字符，排出来只有 15.5 个汉字宽，
 * 以前按「不超过 16 个字」算它不是标签，被拆成「……TP」「整除」两行。18 个汉字宽在表格字号下约 234px，
 * 不到正文栏的四分之一，给别的列留足了位置。
 */
const LABEL_MAX_WIDTH = 18;

function elementsOf(node: HastNode, tags: string[]): HastNode[] {
  return (node.children ?? []).filter((c) => c.type === "element" && tags.includes(c.tagName ?? ""));
}

export function rehypeTableLabels() {
  const walk = (node: HastNode) => {
    if (node.type === "element" && node.tagName === "table") {
      for (const row of elementsOf(node, ["tbody"]).flatMap((b) => elementsOf(b, ["tr"]))) {
        const [first] = elementsOf(row, ["td", "th"]);
        if (first?.tagName === "td" && hanWidth(textOf(first).trim()) <= LABEL_MAX_WIDTH)
          addClass(first, "is-label");
      }
      return;
    }
    for (const child of node.children ?? []) walk(child);
  };
  return walk;
}

/** 不标语言或标 text 的代码块里的 code 元素；别的代码块（带语言的、图、算式）返回 null */
export function plainFenceCode(pre: HastNode | undefined): HastNode | null {
  const code = pre?.children?.[0];
  if (code?.type !== "element" || code.tagName !== "code") return null;
  const cls = code.properties?.className;
  return Array.isArray(cls) && !cls.includes("language-text") ? null : code;
}

/** 要进字格的字符：可见 ASCII、空白和零宽的格式字符以外的一个字符，连同跟在它后面的组合符号 */
const GRID_CHAR = /[^\x20-\x7e\t\r\n\p{Cf}]\p{M}*/gu;

function gridCells(text: string): HastNode[] {
  const out: HastNode[] = [];
  let last = 0;
  for (const m of text.matchAll(GRID_CHAR)) {
    if (m.index > last) out.push({ type: "text", value: text.slice(last, m.index) });
    out.push({
      type: "element",
      tagName: "span",
      properties: { className: WIDE_CHAR.test(m[0]) ? ["wiki-cell", "is-wide"] : ["wiki-cell"] },
      children: [{ type: "text", value: m[0] }],
    });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", value: text.slice(last) });
  return out;
}

/**
 * 纯文本块（```text 或不标语言）多是作者用空格对齐的「形状块」：张量快照、逐层清单。作者按终端的规矩排，
 * 汉字和全角符号占两个半角格，其余字符占一格。可等宽字体栈里没有中英文等宽的字体：汉字回退到思源黑体，
 * 一个字 1em 宽，不到两个半角字（JetBrains Mono 是 1.2em）；→ 不在 JetBrains Mono 的子集里，回退到别的
 * 字体又是另一种宽度。同一列的字因此上下错开。
 *
 * 这里把每个非 ASCII 字符包成一个字格（.wiki-cell，宽字符再加 is-wide），格宽由 wiki.css 按 1ch、2ch 定，
 * 字在格里居中，和终端的排法一样：不管哪个字体画出来都落在作者排的那一列，汉字之间均匀多出 0.2em。
 * 试过把连着的汉字并成一格、字挨着排：词读着自然，可多出的空全堆在词尾，「展开为」后面空出将近两个字，
 * 看着像排错了。ASCII 原样；复制出来的文字不变。
 */
export function rehypeTextGrid() {
  const walk = (node: HastNode) => {
    if (node.type === "element" && isKatexSubtree(node)) return;
    if (node.type === "element" && node.tagName === "pre") {
      const code = plainFenceCode(node);
      if (code)
        code.children = (code.children ?? []).flatMap((c) =>
          c.type === "text" ? gridCells(c.value ?? "") : [c],
        );
      return;
    }
    for (const child of node.children ?? []) walk(child);
  };
  return walk;
}

function isWhitespaceText(node: HastNode): boolean {
  return node.type === "text" && !(node.value ?? "").trim();
}

function stripLeadingMythSeparator(nodes: HastNode[]): HastNode[] {
  const out = [...nodes];
  while (out.length > 0 && isWhitespaceText(out[0]!)) {
    out.shift();
  }
  const first = out[0];
  if (first?.type === "text" && typeof first.value === "string") {
    const cleaned = first.value.replace(/^[\s——–—:：]+/, "");
    if (!cleaned) out.shift();
    else out[0] = { ...first, value: cleaned };
  }
  return out;
}

function parseMythListItem(li: HastNode): { claim: HastNode; truthBlocks: HastNode[] } | null {
  const rawChildren = (li.children ?? []).filter((c) => !isWhitespaceText(c));
  if (rawChildren.length === 0) return null;

  let inlineNodes: HastNode[];
  let trailingBlocks: HastNode[];

  if (rawChildren[0]?.type === "element" && rawChildren[0].tagName === "p") {
    inlineNodes = rawChildren[0].children ?? [];
    trailingBlocks = rawChildren.slice(1);
  } else {
    inlineNodes = li.children ?? [];
    trailingBlocks = [];
  }

  const firstIdx = inlineNodes.findIndex((c) => !isWhitespaceText(c));
  if (firstIdx < 0) return null;
  const claim = inlineNodes[firstIdx];
  if (!claim || claim.type !== "element" || claim.tagName !== "strong") return null;

  const restInline = stripLeadingMythSeparator(inlineNodes.slice(firstIdx + 1));
  if (restInline.length === 0 && trailingBlocks.length === 0) return null;

  const truthBlocks: HastNode[] = [];
  if (restInline.length > 0) {
    truthBlocks.push({
      type: "element",
      tagName: "p",
      properties: {},
      children: restInline,
    });
  }
  truthBlocks.push(...trailingBlocks);
  return { claim, truthBlocks };
}

/**
 * 「## 常见误解」下的 `- **误解陈述** 真相说明` 列表自动升级为原生 HTML/CSS 误区对照卡片：
 * 既保留高显著性的语义色条、卡片边框与「误区 / 真相」视觉锚点，又保留原生文本可复制、
 * 站内链接可点击、Ctrl+F 可检索、KaTeX 公式与窄屏自适应折行，零改动全站 Markdown 正文。
 */
export function rehypeMythCards() {
  return (root: HastNode) => {
    const kids = root.children;
    if (!kids?.length) return;
    for (let i = 0; i < kids.length; i++) {
      const node = kids[i];
      if (
        !(
          node?.type === "element" &&
          node.tagName === "h2" &&
          (node.properties?.id === "常见误解" || textOf(node).trim() === "常见误解")
        )
      ) {
        continue;
      }
      for (let j = i + 1; j < kids.length; j++) {
        const sibling = kids[j];
        if (sibling?.type === "element" && sibling.tagName === "h2") break;
        if (sibling?.type !== "element" || sibling.tagName !== "ul") continue;
        const listItems = (sibling.children ?? []).filter(
          (c): c is HastNode => c.type === "element" && c.tagName === "li",
        );
        if (listItems.length === 0) continue;
        const parsed = listItems.map(parseMythListItem);
        if (parsed.some((p) => p === null)) continue;

        sibling.properties = {
          ...(sibling.properties ?? {}),
          className: ["wiki-myth-list"],
          "data-testid": "wiki-myth-list",
        };
        for (let k = 0; k < listItems.length; k++) {
          const li = listItems[k]!;
          const item = parsed[k]!;
          li.properties = {
            ...(li.properties ?? {}),
            className: ["wiki-myth-item"],
          };
          li.children = [
            {
              type: "element",
              tagName: "div",
              properties: { className: ["wiki-myth-claim"] },
              children: [
                {
                  type: "element",
                  tagName: "span",
                  properties: {
                    className: ["wiki-myth-index"],
                    "aria-hidden": "true",
                  },
                  children: [{ type: "text", value: String(k + 1).padStart(2, "0") }],
                },
                {
                  type: "element",
                  tagName: "strong",
                  properties: { className: ["wiki-myth-claim-text"] },
                  children: item.claim.children ?? [],
                },
              ],
            },
            {
              type: "element",
              tagName: "div",
              properties: { className: ["wiki-myth-truth"] },
              children: [
                {
                  type: "element",
                  tagName: "span",
                  properties: {
                    className: ["wiki-myth-badge", "wiki-myth-badge-truth"],
                    "aria-hidden": "true",
                  },
                  children: [{ type: "text", value: "✓" }],
                },
                {
                  type: "element",
                  tagName: "div",
                  properties: { className: ["wiki-myth-truth-body"] },
                  children: item.truthBlocks,
                },
              ],
            },
          ];
        }

        kids[j] = {
          type: "element",
          tagName: "div",
          properties: {
            className: ["wiki-myth-board"],
            "data-testid": "wiki-myth-board",
          },
          children: [
            {
              type: "element",
              tagName: "div",
              properties: {
                className: ["wiki-myth-head"],
                "aria-hidden": "true",
              },
              children: [
                {
                  type: "element",
                  tagName: "span",
                  properties: { className: ["wiki-myth-head-myth"] },
                  children: [{ type: "text", value: "✕ 常见直觉误区" }],
                },
                {
                  type: "element",
                  tagName: "span",
                  properties: { className: ["wiki-myth-head-truth"] },
                  children: [{ type: "text", value: "✓ 源码与机制真相" }],
                },
              ],
            },
            sibling,
          ],
        };
      }
    }
  };
}

const SOURCE_CHECK_HEADING = "对照源码";
const PARAM_AUTOGEN_HEADING = "参数定义（自动生成）";
const PARAM_LINEAGE_HEADING = "版本谱系";
const PARAM_VERSION_MATRIX_HEADING = "双版本演进对照";

function isH2WithLabel(node: HastNode | undefined, label: string): boolean {
  if (!node || node.type !== "element" || node.tagName !== "h2") return false;
  return node.properties?.id === label || textOf(node).trim() === label;
}

function wrapCollapsibleSection(
  heading: HastNode,
  trailing: HastNode[],
  className: string[],
  testId: string,
): HastNode {
  return {
    type: "element",
    tagName: "details",
    properties: {
      className,
      "data-testid": testId,
    },
    children: [
      {
        type: "element",
        tagName: "summary",
        properties: { className: ["wiki-source-summary"] },
        children: [heading],
      },
      {
        type: "element",
        tagName: "div",
        properties: { className: ["wiki-source-check-body"] },
        children: trailing,
      },
    ],
  };
}

const SLICE_DIFF_HEADING = "版本差异";

/**
 * 从参数页「## 对照源码」开头切出人工核验或切片合成的完整双版本演进表
 * （支持可选前导 `### 版本差异` 标题 + 可选说明段落 + 首张 table），
 * 剩余的 `[C#]` 源码锚点与待核说明留在折叠区内。
 */
function extractLeadingVersionBlock(
  nodes: HastNode[],
): { hoisted: HastNode[]; rest: HastNode[]; strippedHeadingId?: string } | null {
  const elementIndices: number[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n || isWhitespaceText(n)) continue;
    elementIndices.push(i);
    if (elementIndices.length >= 3) break;
  }
  if (elementIndices.length === 0) return null;

  let cursor = 0;
  let strippedHeadingId: string | undefined;
  const firstNode = nodes[elementIndices[0]!];
  if (
    firstNode?.type === "element" &&
    firstNode.tagName === "h3" &&
    (textOf(firstNode).trim() === SLICE_DIFF_HEADING ||
      textOf(firstNode).trim() === PARAM_VERSION_MATRIX_HEADING)
  ) {
    strippedHeadingId =
      typeof firstNode.properties?.id === "string" ? firstNode.properties.id : SLICE_DIFF_HEADING;
    cursor = 1;
  }
  if (cursor >= elementIndices.length) return null;

  const startIdx = elementIndices[cursor]!;
  const headNode = nodes[startIdx];
  let tableIdx = -1;
  if (headNode?.type === "element" && headNode.tagName === "table") {
    tableIdx = startIdx;
  } else if (headNode?.type === "element" && headNode.tagName === "p" && cursor + 1 < elementIndices.length) {
    const nextIdx = elementIndices[cursor + 1]!;
    const nextNode = nodes[nextIdx];
    if (nextNode?.type === "element" && nextNode.tagName === "table") {
      tableIdx = nextIdx;
    }
  }
  if (tableIdx < 0) return null;
  return {
    hoisted: nodes.slice(startIdx, tableIdx + 1),
    rest: nodes.slice(tableIdx + 1),
    ...(strippedHeadingId ? { strippedHeadingId } : {}),
  };
}

/**
 * 页末「## 对照源码」默认折叠让读者顺畅读完教学主干；
 * 对参数页（含「## 参数定义（自动生成）」或「## 版本谱系」）：
 * 1. 把「## 对照源码」开头人工核验的完整双版本演进表前置为默认可见的「## 双版本演进对照」（兼容 `#版本谱系` 锚点）；
 * 2. 页末只留 1 个默认折叠的「## 对照源码」（仅含 `[C#]` 源码锚点与待核说明）；
 * 3. 在阅读器展示层隐藏 AST 原始校验碎代码（「参数定义（自动生成）」）与简陋重复的脚本「版本谱系」
 *    （`.md` 源文件保持原样，供 `param-display.ts`、同步脚本与审计门禁使用）。
 */
export function rehypeCollapsibleSourceSection() {
  return (root: HastNode) => {
    const kids = root.children;
    if (!kids?.length) return;

    const firstH2 = kids.findIndex((c) => c.type === "element" && c.tagName === "h2");
    if (firstH2 < 0) return;

    const preamble = kids.slice(0, firstH2);
    const sections: Array<{ heading: HastNode; nodes: HastNode[] }> = [];
    for (let i = firstH2; i < kids.length; ) {
      const heading = kids[i]!;
      let end = i + 1;
      while (end < kids.length && !(kids[end]?.type === "element" && kids[end]?.tagName === "h2")) {
        end++;
      }
      sections.push({ heading, nodes: kids.slice(i, end) });
      i = end;
    }

    const sourceIdx = sections.findIndex((s) => isH2WithLabel(s.heading, SOURCE_CHECK_HEADING));
    const autogenIdx = sections.findIndex((s) => isH2WithLabel(s.heading, PARAM_AUTOGEN_HEADING));
    const lineageIdx = sections.findIndex((s) => isH2WithLabel(s.heading, PARAM_LINEAGE_HEADING));
    if (sourceIdx < 0 && autogenIdx < 0 && lineageIdx < 0) return;

    const isParamPage = autogenIdx >= 0 || lineageIdx >= 0;

    const out: HastNode[] = [...preamble];
    for (const sec of sections) {
      if (
        isParamPage &&
        (isH2WithLabel(sec.heading, PARAM_AUTOGEN_HEADING) ||
          isH2WithLabel(sec.heading, PARAM_LINEAGE_HEADING))
      ) {
        continue;
      }
      if (isH2WithLabel(sec.heading, SOURCE_CHECK_HEADING)) {
        const trailing = sec.nodes.slice(1);
        if (isParamPage) {
          const split = extractLeadingVersionBlock(trailing);
          if (split) {
            out.push({
              type: "element",
              tagName: "h2",
              properties: {
                id: PARAM_VERSION_MATRIX_HEADING,
                "data-testid": "wiki-param-version-matrix",
              },
              children: [
                {
                  type: "element",
                  tagName: "span",
                  properties: {
                    id: PARAM_LINEAGE_HEADING,
                    className: ["wiki-legacy-anchor"],
                    ariaHidden: "true",
                  },
                  children: [],
                },
                ...(split.strippedHeadingId && split.strippedHeadingId !== PARAM_VERSION_MATRIX_HEADING
                  ? [
                      {
                        type: "element" as const,
                        tagName: "span",
                        properties: {
                          id: split.strippedHeadingId,
                          className: ["wiki-legacy-anchor"],
                          ariaHidden: "true",
                        },
                        children: [],
                      },
                    ]
                  : []),
                { type: "text", value: PARAM_VERSION_MATRIX_HEADING },
              ],
            });
            out.push(...split.hoisted);
            if (split.rest.some((n) => !isWhitespaceText(n))) {
              out.push(
                wrapCollapsibleSection(sec.heading, split.rest, ["wiki-source-check"], "wiki-source-check"),
              );
            }
            continue;
          }
        }
        out.push(wrapCollapsibleSection(sec.heading, trailing, ["wiki-source-check"], "wiki-source-check"));
      } else {
        out.push(...sec.nodes);
      }
    }
    root.children = out;
  };
}

function hasFootnoteProp(props: Record<string, unknown> | undefined, camel: string, kebab: string): boolean {
  if (!props) return false;
  return (
    (props[camel] !== undefined && props[camel] !== false) ||
    (props[kebab] !== undefined && props[kebab] !== false)
  );
}

function stripFootnoteBackrefs(nodes: HastNode[]): HastNode[] {
  const out: HastNode[] = [];
  for (const child of nodes) {
    if (
      child.type === "element" &&
      child.tagName === "a" &&
      hasFootnoteProp(child.properties, "dataFootnoteBackref", "data-footnote-backref")
    ) {
      continue;
    }
    if (child.type === "element" && child.children) {
      out.push({ ...child, children: stripFootnoteBackrefs(child.children) });
    } else {
      out.push(child);
    }
  }
  while (out.length > 0) {
    const last = out[out.length - 1]!;
    if (last.type === "text" && typeof last.value === "string") {
      const trimmed = last.value.replace(/\s+$/, "");
      if (!trimmed) {
        out.pop();
        continue;
      }
      out[out.length - 1] = { ...last, value: trimmed };
    }
    break;
  }
  return out;
}

interface ExtractedFootnote {
  readonly rawId: string;
  readonly slug: string;
  readonly children: HastNode[];
}

/**
 * 将标准 GFM 脚注（`[^note]` + `[^note]: ...`）就近提升为宽屏页边批注（`.wiki-sidenote-row`），
 * 窄屏与分屏态由容器查询自动收拢为段落下方可点开的行内轻书签抽屉，并移除文末孤立的 Footnotes `<section>`
 * （避免在 `## 对照源码` 之后产生多余 `<h2>` 干扰大纲与门禁）。
 */
export function rehypeSidenotes() {
  return (root: HastNode) => {
    const kids = root.children;
    if (!kids?.length) return;

    const sectionIdx = kids.findIndex(
      (c) =>
        c.type === "element" &&
        c.tagName === "section" &&
        hasFootnoteProp(c.properties, "dataFootnotes", "data-footnotes"),
    );
    if (sectionIdx < 0) return;

    const fnSection = kids[sectionIdx]!;
    const ol = (fnSection.children ?? []).find((c) => c.type === "element" && c.tagName === "ol");
    if (!ol?.children?.length) return;

    const footnotes = new Map<string, ExtractedFootnote>();
    for (const item of ol.children) {
      if (item.type !== "element" || item.tagName !== "li") continue;
      const rawId = typeof item.properties?.id === "string" ? item.properties.id : "";
      if (!rawId) continue;
      const slug = rawId.replace(/^user-content-fn-/, "") || rawId;
      const cleanedBlocks = stripFootnoteBackrefs(item.children ?? []).filter((c) => !isWhitespaceText(c));
      // 单段边注拆去外层 <p> 以保持紧凑排版；多段或含列表时完整保留内部块结构
      const singlePara =
        cleanedBlocks.length === 1 && cleanedBlocks[0]?.type === "element" && cleanedBlocks[0].tagName === "p"
          ? (cleanedBlocks[0].children ?? [])
          : cleanedBlocks;
      footnotes.set(rawId, { rawId, slug, children: singlePara });
    }
    if (footnotes.size === 0) return;

    const consumedIds = new Set<string>();

    const rewriteInlineRefs = (
      node: HastNode,
      found: Array<{ fn: ExtractedFootnote; num: string; refId: string }>,
    ): void => {
      const children = node.children;
      if (!children?.length) return;
      for (let i = 0; i < children.length; i++) {
        const child = children[i]!;
        if (child.type === "element" && child.tagName === "sup") {
          const anchor = (child.children ?? []).find(
            (c) =>
              c.type === "element" &&
              c.tagName === "a" &&
              hasFootnoteProp(c.properties, "dataFootnoteRef", "data-footnote-ref"),
          );
          const href = typeof anchor?.properties?.href === "string" ? anchor.properties.href : "";
          const targetRawId = href.startsWith("#") ? decodeURIComponent(href.slice(1)) : "";
          const fn = targetRawId ? footnotes.get(targetRawId) : undefined;
          if (anchor && fn) {
            const num = textOf(anchor).trim() || String(found.length + 1);
            const refId =
              typeof anchor.properties?.id === "string" ? anchor.properties.id : `fnref-${fn.slug}-${num}`;
            const uniqueSlug = consumedIds.has(fn.rawId) ? `${fn.slug}-${num}` : fn.slug;
            consumedIds.add(fn.rawId);
            const resolvedFn: ExtractedFootnote = uniqueSlug === fn.slug ? fn : { ...fn, slug: uniqueSlug };
            found.push({ fn: resolvedFn, num, refId });
            children[i] = {
              type: "element",
              tagName: "sup",
              properties: { className: ["wiki-sidenote-sup"] },
              children: [
                {
                  type: "element",
                  tagName: "button",
                  properties: {
                    type: "button",
                    id: refId,
                    className: ["wiki-sidenote-ref"],
                    "data-sidenote-id": resolvedFn.slug,
                    "data-sidenote-num": num,
                    "aria-controls": `sidenote-${resolvedFn.slug}`,
                    "aria-expanded": "false",
                    "aria-label": `页边批注 ${num}`,
                  },
                  children: [{ type: "text", value: num }],
                },
              ],
            };
            continue;
          }
        }
        if (child.type === "element") {
          rewriteInlineRefs(child, found);
        }
      }
    };

    const nextRootChildren: HastNode[] = [];
    let inSourceSection = false;
    for (let i = 0; i < kids.length; i++) {
      if (i === sectionIdx) continue;
      const block = kids[i]!;
      if (isH2WithLabel(block, SOURCE_CHECK_HEADING)) {
        inSourceSection = true;
      }
      if (!inSourceSection && block.type === "element" && block.tagName !== "h1" && block.tagName !== "h2") {
        const found: Array<{ fn: ExtractedFootnote; num: string; refId: string }> = [];
        rewriteInlineRefs(block, found);
        if (found.length > 0) {
          const noteCards: HastNode[] = found.map(({ fn, num }) => ({
            type: "element",
            tagName: "div",
            properties: {
              id: `sidenote-${fn.slug}`,
              className: ["wiki-sidenote"],
              "data-sidenote-id": fn.slug,
              "data-sidenote-num": num,
              "data-testid": `wiki-sidenote-${fn.slug}`,
              role: "note",
            },
            children: [
              ...(fn.rawId !== `sidenote-${fn.slug}`
                ? [
                    {
                      type: "element" as const,
                      tagName: "span",
                      properties: {
                        id: fn.rawId,
                        className: ["wiki-legacy-anchor"],
                        ariaHidden: "true",
                      },
                      children: [],
                    },
                  ]
                : []),
              {
                type: "element",
                tagName: "span",
                properties: {
                  className: ["wiki-sidenote-num"],
                  "aria-hidden": "true",
                },
                children: [{ type: "text", value: num }],
              },
              {
                type: "element",
                tagName: "div",
                properties: { className: ["wiki-sidenote-body"] },
                children: fn.children,
              },
            ],
          }));

          nextRootChildren.push({
            type: "element",
            tagName: "div",
            properties: {
              className: ["wiki-sidenote-row"],
              "data-testid": "wiki-sidenote-row",
            },
            children: [
              {
                type: "element",
                tagName: "div",
                properties: { className: ["wiki-sidenote-main"] },
                children: [block],
              },
              {
                type: "element",
                tagName: "aside",
                properties: {
                  className: ["wiki-sidenote-rail"],
                  "aria-label": "页边批注",
                },
                children: noteCards,
              },
            ],
          });
          continue;
        }
      }
      nextRootChildren.push(block);
    }

    // 若「## 对照源码」内仍有未提升的传统脚注，仅保留未消费项；全部提升完毕则彻底移除尾部 Footnotes 节
    const unconsumedItems = (ol.children ?? []).filter((item) => {
      if (item.type !== "element" || item.tagName !== "li") return false;
      const rawId = typeof item.properties?.id === "string" ? item.properties.id : "";
      return Boolean(rawId && !consumedIds.has(rawId));
    });
    if (unconsumedItems.length > 0) {
      nextRootChildren.push({
        ...fnSection,
        children: (fnSection.children ?? []).map((c) =>
          c.type === "element" && c.tagName === "ol" ? { ...c, children: unconsumedItems } : c,
        ),
      });
    }

    root.children = nextRootChildren;
  };
}

export const WIKI_REHYPE_PLUGINS: Options["rehypePlugins"] = [
  rehypeKatex,
  rehypeStandaloneMath,
  rehypeCodeBreaks,
  rehypeTableLabels,
  rehypeTextGrid,
  rehypeMythCards,
  rehypeSidenotes,
  rehypeCollapsibleSourceSection,
];

export function createWikiRehypePlugins(
  legacyAnchors?: Readonly<Record<string, string>>,
): Options["rehypePlugins"] {
  if (!legacyAnchors || Object.keys(legacyAnchors).length === 0) return WIKI_REHYPE_PLUGINS;
  return [...(WIKI_REHYPE_PLUGINS ?? []), [rehypeLegacyAnchors, legacyAnchors]];
}
