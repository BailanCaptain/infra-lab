/**
 * 回答引用校验与 Markdown 渲染文本提取（服务端、评测与 lint 专用）。
 * 独立于 `retrieve.ts` / `search-core.ts`，避免浏览器端检索和知识库首屏静态引入
 * `unified` / `remark-*` 管线（~437 KB `markdown-katex` chunk）。
 */
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { EVIDENCE_MARK_RE } from "./evidenceMarks";
import type { HastNode, MarkdownLinkAstNode } from "./markdown";

export interface CitationVerdict {
  cited: boolean;
  /** agent 自己声明「未收录」，属于诚实回答，不判违规 */
  selfDeclaredUncovered: boolean;
  reason?: string;
}

const createCitationMarkdownParser = () => unified().use(remarkParse).use(remarkGfm).use(remarkCjkFriendly);
const createChatMarkdownHastRunner = () => unified().use(remarkRehype);

let citationMarkdownParser: ReturnType<typeof createCitationMarkdownParser> | undefined;
let chatMarkdownHastRunner: ReturnType<typeof createChatMarkdownHastRunner> | undefined;

function getCitationMarkdownParser() {
  if (!citationMarkdownParser) {
    citationMarkdownParser = createCitationMarkdownParser();
  }
  return citationMarkdownParser;
}

function getChatMarkdownHastRunner() {
  if (!chatMarkdownHastRunner) {
    chatMarkdownHastRunner = createChatMarkdownHastRunner();
  }
  return chatMarkdownHastRunner;
}

type PositionedAstNode = MarkdownLinkAstNode & {
  value?: string;
  position?: { start?: { offset?: number }; end?: { offset?: number } };
};

/** 指向 wiki 页的链接目标：相对 md 链接或 hash 路由。 */
const WIKI_PAGE_HREF_RE =
  /^(?:#\/wiki\/[a-z0-9-]+|(?:\.\.\/)?(?:concepts|sources|params)\/[a-z0-9-]+\.md)(?:#[^\s)]*)?$/i;

const citationAstCache = new Map<string, PositionedAstNode>();
const citationHastCache = new Map<string, HastNode>();

export function parseCitationMarkdownAst(text: string): PositionedAstNode {
  if (text.length <= 131_072) {
    const cached = citationAstCache.get(text);
    if (cached) return cached;
  }
  const parsed = getCitationMarkdownParser().parse(text) as unknown as PositionedAstNode;
  if (text.length <= 131_072) {
    if (citationAstCache.size >= 256) {
      const oldest = citationAstCache.keys().next().value;
      if (oldest !== undefined) citationAstCache.delete(oldest);
    }
    citationAstCache.set(text, parsed);
  }
  return parsed;
}

/**
 * 与 ChatMarkdown (`<ReactMarkdown skipHtml remarkPlugins={[remarkGfm, remarkCjkFriendly]}>`) 共用同一套
 * `remarkParse -> remarkGfm -> remarkCjkFriendly -> remarkRehype` 渲染管线，使链接解析、同名引用遮蔽、
 * 重复脚注定义、嵌套脚注展开及未引用 link definition 丢弃行为与前端实际 DOM 100% 一致。
 */
function renderCitationHast(text: string): HastNode {
  if (text.length <= 131_072) {
    const cached = citationHastCache.get(text);
    if (cached) return cached;
  }
  const mdast = getCitationMarkdownParser().parse(text);
  const hast = getChatMarkdownHastRunner().runSync(mdast) as unknown as HastNode;
  if (text.length <= 131_072) {
    if (citationHastCache.size >= 256) {
      const oldest = citationHastCache.keys().next().value;
      if (oldest !== undefined) citationHastCache.delete(oldest);
    }
    citationHastCache.set(text, hast);
  }
  return hast;
}

function isSkippedHastElement(node: HastNode): boolean {
  if (node.type !== "element") return false;
  if (node.tagName === "pre" || node.tagName === "code") return true;
  const props = node.properties ?? {};
  if (props.id === "footnote-label") return true;
  if (Array.isArray(props.className) && props.className.includes("sr-only")) return true;
  if ("dataFootnoteRef" in props || "dataFootnoteBackref" in props) return true;
  return false;
}

function flattenHastInlineText(node: HastNode): string {
  if (node.type === "comment" || isSkippedHastElement(node)) return "";
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(flattenHastInlineText).join("");
}

export interface ExtractedEvidenceMark {
  label: string;
  level: string;
  index: string;
  href?: string | undefined;
}

export function extractVisibleEvidenceMarks(text: string): ExtractedEvidenceMark[] {
  const hast = renderCitationHast(text);
  const marks: ExtractedEvidenceMark[] = [];
  const bareLabelRe = /^([SCDAIM!])(\d*)$/;

  const walk = (node: HastNode) => {
    if (node.type === "comment" || isSkippedHastElement(node)) return;
    if (node.type === "element" && node.tagName === "a") {
      const rawHref = node.properties?.href;
      const href = typeof rawHref === "string" ? rawHref : undefined;
      const linkText = flattenHastInlineText(node);
      const single = bareLabelRe.exec(linkText.trim());
      if (single) {
        marks.push({ label: `[${single[1]}${single[2]}]`, level: single[1]!, index: single[2]!, href });
      } else {
        for (const m of linkText.matchAll(new RegExp(EVIDENCE_MARK_RE.source, "g"))) {
          marks.push({ label: m[0], level: m[1]!, index: m[2] ?? "", href });
        }
      }
      return;
    }
    if (node.type === "text" && typeof node.value === "string") {
      for (const m of node.value.matchAll(new RegExp(EVIDENCE_MARK_RE.source, "g"))) {
        marks.push({ label: m[0], level: m[1]!, index: m[2] ?? "" });
      }
      return;
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(hast);
  return marks;
}

export function citedPageLinks(answer: string): string[] {
  const hast = renderCitationHast(answer);
  const urls: string[] = [];
  const walk = (node: HastNode) => {
    if (node.type === "comment" || isSkippedHastElement(node)) return;
    if (node.type === "element" && node.tagName === "a") {
      const rawHref = node.properties?.href;
      if (typeof rawHref === "string") urls.push(rawHref);
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(hast);
  return urls.filter((url) => WIKI_PAGE_HREF_RE.test(url));
}

const HAST_BLOCK_TAGS = new Set([
  "p",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "td",
  "th",
  "dt",
  "dd",
]);

function isBlockHastNode(node: HastNode): boolean {
  return Boolean(node.type === "element" && node.tagName && HAST_BLOCK_TAGS.has(node.tagName));
}

function subtreeHasBlockHastNode(node: HastNode): boolean {
  if (node.type === "comment" || isSkippedHastElement(node)) return false;
  if (isBlockHastNode(node)) return true;
  return (node.children ?? []).some(subtreeHasBlockHastNode);
}

export function extractRenderedHastText(text: string): string {
  const hast = renderCitationHast(text);
  const blocks: string[] = [];
  const walk = (node: HastNode) => {
    if (node.type === "comment" || isSkippedHastElement(node)) return;
    const children = node.children ?? [];
    if (isBlockHastNode(node) && !children.some(subtreeHasBlockHastNode)) {
      const line = flattenHastInlineText(node).trim();
      if (line) blocks.push(line);
      return;
    }
    let inlineBuf = "";
    const flushInline = () => {
      const line = inlineBuf.trim();
      if (line) blocks.push(line);
      inlineBuf = "";
    };
    for (const child of children) {
      if (child.type === "comment" || isSkippedHastElement(child)) continue;
      if (subtreeHasBlockHastNode(child)) {
        flushInline();
        walk(child);
      } else {
        inlineBuf += flattenHastInlineText(child);
      }
    }
    flushInline();
  };
  walk(hast);
  return blocks.join("\n");
}

/** Shared exclusion of code blocks, inline code, and raw link definitions from prose checks. */
export function citationProse(text: string): string {
  const tree = parseCitationMarkdownAst(text);
  const ranges: [number, number][] = [];
  const walk = (node: PositionedAstNode) => {
    if (node.type === "code" || node.type === "inlineCode" || node.type === "definition") {
      const start = node.position?.start?.offset;
      const end = node.position?.end?.offset;
      if (typeof start === "number" && typeof end === "number" && end > start) {
        ranges.push([start, end]);
      }
      return;
    }
    for (const child of (node.children as PositionedAstNode[] | undefined) ?? []) walk(child);
  };
  walk(tree);
  if (ranges.length === 0) return text;
  ranges.sort((a, b) => a[0] - b[0]);
  let out = "";
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start < cursor) continue;
    out += text.slice(cursor, start);
    cursor = end;
  }
  out += text.slice(cursor);
  return out;
}

export function matchesCitedPage(
  href: string,
  file: string,
  legacyIds?: readonly string[] | undefined,
): boolean {
  const fragment = href.indexOf("#", 1); // Preserve the leading hash of a Wiki route.
  const page = fragment < 0 ? href : href.slice(0, fragment);
  if (page === file || page === `../${file}`) return true;
  const canonicalId = file.split("/").at(-1)!.slice(0, -3);
  if (page === `#/wiki/${canonicalId}`) return true;
  return Boolean(legacyIds?.some((legacyId) => page === `#/wiki/${legacyId}`));
}

/** agent 明确声明知识库没有这一条 */
const UNCOVERED = /（未收录）|\(未收录\)|知识库里?还没有|知识库[中内]没有|尚未收录/;

function isPureClarificationQuestion(proseText: string): boolean {
  const cleaned = proseText.trim();
  if (!cleaned || !/[?？]/.test(cleaned)) return false;
  const withoutTokenDots = cleaned.replace(/(?<=[A-Za-z0-9_])\.(?=[A-Za-z0-9_])/g, "_");
  if (/[。．.!！;；]/.test(withoutTokenDots)) return false;
  const clauses = withoutTokenDots
    .split(/(?:\r?\n+|(?:\.{2,}|[…⋯]+)(?!\s*[?？]))/)
    .map((line) => line.trim())
    .filter(Boolean);
  return clauses.length > 0 && clauses.every((line) => /[?？][”"’')）\]】]*$/.test(line));
}

export function citationCheck(answer: string): CitationVerdict {
  const text = answer.trim();
  if (!text) return { cited: false, selfDeclaredUncovered: false, reason: "回答为空" };

  const visibleProse = extractRenderedHastText(text);
  if (UNCOVERED.test(visibleProse)) return { cited: true, selfDeclaredUncovered: true };
  if (citedPageLinks(text).length) return { cited: true, selfDeclaredUncovered: false };

  if (isPureClarificationQuestion(visibleProse)) return { cited: true, selfDeclaredUncovered: false };

  return {
    cited: false,
    selfDeclaredUncovered: false,
    reason: "回答里有断言但没有引用任何知识库页面",
  };
}
