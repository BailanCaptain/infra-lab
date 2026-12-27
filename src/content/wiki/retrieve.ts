/**
 * 检索的单一入口（F001 AC10）。
 * 保持零 unified/remark 依赖，避免浏览器检索与首屏静态拉入 `markdown-katex`。
 * 回答引用校验与 Markdown 渲染文本提取见 `citation-check.ts`。
 */

import { type ReaderSearchIndex, readerSearchIndexSchema } from "./schema";
import {
  buildIndexFromComposedPages,
  buildLookupMaps,
  collectQueryPostingTerms,
  deserializeSearchIndex,
  type FieldTf,
  type Hit,
  type Index,
  type PageIndex,
  type PageNameTokens,
  type RetrieveOptions,
  retrieve,
  type SearchIndex,
  terms,
  validateSearchIndexEnvelope,
} from "./search-core";
import { composePageWithVersionSlice } from "./slices";

export {
  buildIndexFromComposedPages,
  buildLookupMaps,
  collectQueryPostingTerms,
  deserializeSearchIndex,
  type FieldTf,
  type Hit,
  type Index,
  type PageIndex,
  type PageNameTokens,
  type RetrieveOptions,
  retrieve,
  type SearchIndex,
  terms,
  validateSearchIndexEnvelope,
};

export function buildIndex(pages: PageIndex[]): Index {
  const composed = pages.map((p) => {
    if (!p.versionSlice) return p;
    const effectiveText = composePageWithVersionSlice(
      { id: p.id, body: p.text, sources: [] },
      p.versionSlice,
    ).body;
    return { ...p, text: effectiveText };
  });
  return buildIndexFromComposedPages(composed);
}

/**
 * 把构建期/服务端锁定的 Index 序列化为紧凑载荷：只保留页面元数据与倒排统计，
 * 不携带任何 Markdown 正文、编译 AST、图 SVG 或来源列表。
 */
export function serializeSearchIndex(index: Index, revision: string): ReaderSearchIndex {
  const pageIdxById = new Map(index.pages.map((p, idx) => [p.id, idx]));
  const pages = index.pages.map((p) => ({
    id: p.id,
    ...(p.file ? { file: p.file } : {}),
    ...(p.legacyIds?.length ? { legacyIds: [...p.legacyIds] } : {}),
    title: p.title,
    ...(p.displayTitle ? { displayTitle: p.displayTitle } : {}),
    aliases: [...p.aliases],
    summary: p.summary,
    chapters: [...p.chapters],
    evidence: p.evidence,
    relations: p.relations ?? [],
    related: p.related ?? [],
  }));
  const fieldLen = index.pages.map((p) => {
    const len = index.fieldLen.get(p.id) ?? [0, 0, 0];
    return [len[0], len[1], len[2]] as FieldTf;
  });
  const postings: Record<string, number[]> = {};
  for (const [term, byPage] of index.postings) {
    const flat: number[] = [];
    for (const [pageId, tf] of byPage) {
      const idx = pageIdxById.get(pageId);
      if (idx === undefined) continue;
      flat.push(idx, tf[0], tf[1], tf[2]);
    }
    if (flat.length > 0) postings[term] = flat;
  }
  return readerSearchIndexSchema.parse({
    version: 1,
    revision,
    pages,
    fieldLen,
    avgLen: [index.avgLen[0], index.avgLen[1], index.avgLen[2]],
    postings,
  });
}
