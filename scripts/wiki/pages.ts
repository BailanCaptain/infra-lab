/**
 * 读 wiki 页面：gray-matter 解 frontmatter → 规范化（Date → 字符串）→ zod 校验。
 * 只负责 concepts/ 与 sources/；草稿由 ingest 引擎单独调用 parsePage。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import matter from "gray-matter";
import { type PageFrontmatter, pageFrontmatterSchema } from "../../src/content/wiki/schema";
import {
  composePageWithVersionSlice,
  parseVersionSlice,
  SLICE_DIR,
  sliceRelPath,
  type VersionSlice,
} from "../../src/content/wiki/slices";
import { readByStamp } from "./review-files";

/** 参数页单独一个目录：它的「版本谱系」由脚本生成，与手写页的处理不同 */
export const PAGE_DIRS = ["concepts", "params", "sources"] as const;

export interface WikiPage {
  /** 相对 wikiRoot 的 posix 路径 */
  file: string;
  fm: PageFrontmatter;
  body: string;
  /** 正文第一行在文件里是第几行（1 起）；lint 报行号时换算成文件行号。手工拼的页不给就按正文算 */
  bodyLine?: number;
  /** 若绑定了 `wiki/slices/<id>.yaml`，记录切片相对路径与原始 `.md` 的 sources 数量 */
  sliceFile?: string;
  baseSourcesCount?: number;
}

export interface LoadedVersionSlice {
  file: string;
  raw: string;
  slice: VersionSlice;
}

export interface PageProblem {
  file: string;
  rule: string;
  message: string;
}

function normalize(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    out[k] = v instanceof Date ? v.toISOString().slice(0, 10) : v;
  }
  return out;
}

export function parsePage(file: string, text: string): { page?: WikiPage; problems: PageProblem[] } {
  const problems: PageProblem[] = [];
  let data: Record<string, unknown>;
  let body: string;
  try {
    const m = matter(text);
    data = normalize(m.data as Record<string, unknown>);
    body = m.content;
  } catch (e) {
    return { problems: [{ file, rule: "schema", message: `frontmatter 解析失败：${(e as Error).message}` }] };
  }
  const r = pageFrontmatterSchema.safeParse(data);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join(".") || "frontmatter"}: ${i.message}`).join("；");
    return { problems: [{ file, rule: "schema", message: msg }] };
  }
  const stem = basename(file, ".md");
  if (stem !== r.data.id)
    problems.push({ file, rule: "id-file", message: `文件名 ${stem} 与 id ${r.data.id} 不一致` });
  // gray-matter 的 content 是原文的后缀，前面有几个换行，正文就从下一行开始
  const bodyLine = text.slice(0, text.length - body.length).split("\n").length;
  return { page: { file, fm: r.data, body, bodyLine }, problems };
}

/** 把单页与可选外部版本切片按唯一纯函数 `composePageWithVersionSlice` 合成。 */
export function composeWikiPage(page: WikiPage, slice?: VersionSlice | null): WikiPage {
  if (!slice) return page;
  const composed = composePageWithVersionSlice(
    { id: page.fm.id, body: page.body, sources: page.fm.sources, verified: page.fm.verified },
    slice,
  );
  return {
    ...page,
    fm: { ...page.fm, sources: composed.sources, verified: composed.verified },
    body: composed.body,
    sliceFile: sliceRelPath(page.fm.id),
    baseSourcesCount: composed.sliceSourceOffset,
  };
}

/**
 * 复用已解析的 WikiPage 合成含外部版本切片的有效文本，避免对同一篇 `.md` 重复调用 gray-matter / Zod `parsePage`。
 */
export function composeRawMarkdownFromParsed(
  page: WikiPage,
  rawText: string,
  slice?: VersionSlice | null,
): string {
  if (!slice) return rawText;
  const composed = composePageWithVersionSlice(
    {
      id: page.fm.id,
      body: page.body,
      sources: page.fm.sources,
      verified: page.fm.verified,
    },
    slice,
  );
  if (!composed.hasSlice) return rawText;
  const prefix = rawText.endsWith(page.body) ? rawText.slice(0, rawText.length - page.body.length) : "";
  const refTag = (src: string) => (/^https?:\/\//.test(src) ? "S" : "C");
  const sliceSourcesBlock = slice.sources.length
    ? `\n\n#### 版本切片来源索引\n\n${slice.sources
        .map((src, i) => `- [${refTag(src)}${composed.sliceSourceOffset + i + 1}] ${src}`)
        .join("\n")}\n`
    : "";
  return `${prefix}${composed.body.trimEnd()}${sliceSourcesBlock}`;
}

/** 保持磁盘 frontmatter 原文不动，仅将正文部分合成为含外部切片的完整有效文本（用于问答评判/MCP 读取，不污染 `pageTexts`）。 */
export function composeRawMarkdownWithSlice(
  file: string,
  rawText: string,
  slice?: VersionSlice | null,
): string {
  if (!slice) return rawText;
  const parsed = parsePage(file, rawText);
  if (!parsed.page || parsed.problems.length) return rawText;
  return composeRawMarkdownFromParsed(parsed.page, rawText, slice);
}

export function loadVersionSlices(wikiRoot: string): {
  slices: Map<string, LoadedVersionSlice>;
  problems: PageProblem[];
} {
  const slices = new Map<string, LoadedVersionSlice>();
  const problems: PageProblem[] = [];
  const abs = join(wikiRoot, SLICE_DIR);
  if (!existsSync(abs)) return { slices, problems };
  const names = readdirSync(abs)
    .filter((n) => n.endsWith(".yaml"))
    .sort();
  for (const r of readByStamp("slices", abs, names, (name) => {
    const file = `${SLICE_DIR}/${name}`;
    const raw = readFileSync(join(abs, name), "utf8");
    const stem = basename(name, ".yaml");
    try {
      const slice = parseVersionSlice(raw, stem);
      return { entry: { file, raw, slice } as LoadedVersionSlice, problems: [] as PageProblem[] };
    } catch (e) {
      return {
        problems: [{ file, rule: "slice-schema", message: (e as Error).message }],
      };
    }
  })) {
    if (r.entry) slices.set(r.entry.slice.pageId, r.entry);
    problems.push(...r.problems);
  }
  return structuredClone({ slices, problems });
}

/** Unchanged page files are not reparsed; every caller gets its own copies. */
export function loadPages(
  wikiRoot: string,
  opts: { includeSlices?: boolean } = {},
): { pages: WikiPage[]; problems: PageProblem[] } {
  const pages: WikiPage[] = [];
  const problems: PageProblem[] = [];
  for (const dir of PAGE_DIRS) {
    const abs = join(wikiRoot, dir);
    if (!existsSync(abs)) continue;
    const names = readdirSync(abs)
      .filter((n) => n.endsWith(".md"))
      .sort();
    for (const r of readByStamp("pages", abs, names, (name) =>
      parsePage(`${dir}/${name}`, readFileSync(join(abs, name), "utf8")),
    )) {
      if (r.page) pages.push(r.page);
      problems.push(...r.problems);
    }
  }
  if (opts.includeSlices !== false) {
    const { slices, problems: sliceProblems } = loadVersionSlices(wikiRoot);
    problems.push(...sliceProblems);
    const matched = new Set<string>();
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i]!;
      const entry = slices.get(page.fm.id);
      if (entry) {
        matched.add(page.fm.id);
        pages[i] = composeWikiPage(page, entry.slice);
      }
    }
    for (const [id, entry] of slices) {
      if (!matched.has(id)) {
        problems.push({
          file: entry.file,
          rule: "orphan-slice",
          message: `版本切片 ${entry.file} 对应的页面 id「${id}」不存在`,
        });
      }
    }
  }
  return structuredClone({ pages, problems });
}
