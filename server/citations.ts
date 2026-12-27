import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { composeWikiPage, parsePage } from "../scripts/wiki/pages";
import {
  type CitationVerdict,
  citationCheck,
  citedPageLinks,
  extractVisibleEvidenceMarks,
  matchesCitedPage,
} from "../src/content/wiki/citation-check";
import { NUMBERED_EVIDENCE_LEVELS } from "../src/content/wiki/evidenceMarks";
import { parseVersionSlice, sliceRelPath } from "../src/content/wiki/slices";

export interface CitationSliceContext {
  files?: readonly { file: string; text: string }[] | undefined;
  wikiRoot?: string | undefined;
}

function resolveComposedPage(source: { file: string; text: string }, ctx?: CitationSliceContext) {
  const parsed = parsePage(source.file, source.text);
  if (!parsed.page || parsed.problems.length) return parsed;
  const rel = sliceRelPath(parsed.page.fm.id);
  let sliceRaw = ctx?.files?.find((f) => f.file === rel)?.text;
  if (sliceRaw === undefined && ctx?.wikiRoot) {
    const abs = join(ctx.wikiRoot, rel);
    if (existsSync(abs)) sliceRaw = readFileSync(abs, "utf8");
  }
  if (!sliceRaw) return parsed;
  try {
    const slice = parseVersionSlice(sliceRaw, parsed.page.fm.id);
    return { page: composeWikiPage(parsed.page, slice), problems: [] };
  } catch (e) {
    return {
      problems: [{ file: rel, rule: "slice-schema", message: (e as Error).message }],
    };
  }
}

export function pageMatchesCitedHref(href: string, page: { file: string; text: string }): boolean {
  if (matchesCitedPage(href, page.file)) return true;
  if (!href.startsWith("#/wiki/")) return false;
  const parsed = parsePage(page.file, page.text);
  return Boolean(parsed.page && matchesCitedPage(href, page.file, parsed.page.fm.legacyIds));
}

/** Copyable forms derived from the same snapshot and validator used after answering. */
export function answerCitationGuide(pages: { file: string; text: string }[], ctx?: CitationSliceContext) {
  return pages.flatMap((source) => {
    const { page, problems } = resolveComposedPage(source, ctx);
    if (!page || problems.length) return [];
    const pageLink = `[${page.fm.id}](${source.file})`;
    const sourceLinks = [
      ...new Set(
        extractVisibleEvidenceMarks(page.body)
          .filter((mark) => NUMBERED_EVIDENCE_LEVELS.has(mark.level) && mark.index.length > 0)
          .map((mark) => `${mark.label}(${source.file})`),
      ),
    ].filter((link) => checkAnswerCitations(link, [source], ctx).cited);
    return [{ pageLink, sourceLinks }];
  });
}

/** Syntax and snapshot ownership only; never certifies a claim's meaning or that the agent read it. */
export function checkAnswerCitations(
  answer: string,
  pages: { file: string; text: string }[],
  ctx?: CitationSliceContext,
): CitationVerdict {
  const fail = (reason: string): CitationVerdict => ({ cited: false, selfDeclaredUncovered: false, reason });
  const resolvePage = (href: string) => pages.find((page) => pageMatchesCitedHref(href, page));
  for (const href of citedPageLinks(answer)) {
    if (!resolvePage(href)) return fail(`引用页面不在当前知识版本中：${href}`);
  }
  // Extract evidence marks via rendered HAST (supporting <url>, link titles, and reference links; excluding code, HTML, and unreferenced footnotes).
  for (const { label, level, index, href } of extractVisibleEvidenceMarks(answer)) {
    if (!NUMBERED_EVIDENCE_LEVELS.has(level)) {
      if (index) return fail(`${label} 不能带来源编号；推导与推断不能冒充一手证据。`);
      continue;
    }
    const source = href ? resolvePage(href) : undefined;
    if (!index || !source) return fail(`${label} 未明确绑定所属页；请将带编号的标记直接链接到知识库页面。`);
    const parsed = resolveComposedPage(source, ctx);
    const page = parsed.page;
    if (!page || parsed.problems.length) return fail(`引用页面无法解析：${source.file}`);
    const ordinal = Number(index);
    if (!Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > page.fm.sources.length)
      return fail(`${source.file} 没有第 ${index} 条来源。`);
    if (!extractVisibleEvidenceMarks(page.body).some((m) => m.label === label))
      return fail(`${source.file} 没有该证据标记 ${label}；请沿用原页等级与编号。`);
  }
  return citationCheck(answer);
}
