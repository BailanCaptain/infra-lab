/**
 * 外部版本切片（`wiki/slices/<id>.yaml`）单一真相源与纯函数合成器。
 *
 * 磁盘 `.md` 保持主基线 `fm.sources`（>= 1）与原始字节（保护 `answers.ts` CAS 与参数定义索引）；
 * 切片中声明的 `sources` 按确定性偏移 `fm.sources.length + 1 .. N` 并入 `effectiveSources`，
 * 并将渲染后的四版本对照块注入 `## 对照源码` 开头，同源供给编译器、证据包、检索、审校与 MCP。
 */
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { EVIDENCE_MARK_RE, NUMBERED_EVIDENCE_LEVELS } from "./evidenceMarks";
import { ID_RE, isSourceRef } from "./schema";

export const V2_VERSION_WINDOW = [
  "releases/v0.30.0",
  "releases/v0.32.0rc",
  "releases/v0.34.0",
  "main",
] as const;

export const VERSION_COLUMN_LABELS: Readonly<Record<string, string>> = {
  "releases/v0.30.0": "v0.30.0（主基线）",
  "releases/v0.32.0rc": "v0.32.0rc",
  "releases/v0.34.0": "v0.34.0（预览）",
  main: "main",
};

export const SLICE_DIR = "slices";
export const SLICE_HEADING = "版本差异";

export function sliceRelPath(pageId: string): string {
  return `${SLICE_DIR}/${pageId}.yaml`;
}

export function formatSliceVersionColumn(ref: string): string {
  return VERSION_COLUMN_LABELS[ref] ?? ref.replace(/^releases\//, "");
}

const sourceRefField = z
  .string()
  .refine(
    isSourceRef,
    "slice sources 每项必须是 repo@commit:path#L起-L止、HTTP(S) URL 或带行号的 raw 快照引用",
  );

export const sliceMatrixRowSchema = z
  .object({
    aspect: z.string().min(1),
    cells: z.record(z.string().min(1), z.string()),
  })
  .strict();
export type SliceMatrixRow = z.infer<typeof sliceMatrixRowSchema>;

export const versionSliceSchema = z
  .object({
    pageId: z.string().regex(ID_RE, "pageId 必须为小写连字符 ID"),
    baseline: z.string().min(1).default("releases/v0.30.0"),
    versions: z
      .array(z.string().min(1))
      .min(1)
      .default([...V2_VERSION_WINDOW]),
    updated: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "updated 必须是 YYYY-MM-DD")
      .optional(),
    summary: z.string().min(1).optional(),
    matrix: z.array(sliceMatrixRowSchema).default([]),
    notes: z.string().optional(),
    sources: z.array(sourceRefField).default([]),
    verified: z.array(z.string().min(1)).default([]),
  })
  .strict()
  .superRefine((slice, ctx) => {
    const versionSet = new Set(slice.versions);
    slice.matrix.forEach((row, idx) => {
      for (const ver of Object.keys(row.cells)) {
        if (!versionSet.has(ver)) {
          ctx.addIssue({
            code: "custom",
            path: ["matrix", idx, "cells", ver],
            message: `矩阵列「${ver}」不在 versions 列表（${slice.versions.join("、")}）中`,
          });
        }
      }
    });
    const checkText = (text: string | undefined, path: (string | number)[]) => {
      if (!text) return;
      for (const mark of collectNumberedMarks(text)) {
        if (mark.index < 1 || mark.index > slice.sources.length) {
          ctx.addIssue({
            code: "custom",
            path,
            message: `切片内 [${mark.level}${mark.index}] 超出 slice.sources 范围（共 ${slice.sources.length} 条）`,
          });
        }
      }
    };
    checkText(slice.summary, ["summary"]);
    checkText(slice.notes, ["notes"]);
    slice.matrix.forEach((row, idx) => {
      checkText(row.aspect, ["matrix", idx, "aspect"]);
      for (const [ver, cell] of Object.entries(row.cells)) {
        checkText(cell, ["matrix", idx, "cells", ver]);
      }
    });
  });

export type VersionSlice = z.infer<typeof versionSliceSchema>;

export function parseVersionSlice(rawYaml: string, expectedPageId?: string): VersionSlice {
  const parsed = parseYaml(rawYaml);
  const slice = versionSliceSchema.parse(parsed);
  if (expectedPageId && slice.pageId !== expectedPageId) {
    throw new Error(`切片 pageId「${slice.pageId}」与目标页「${expectedPageId}」不一致`);
  }
  return slice;
}

/** 仅扫描代码围栏与行内反引号之外的文本段，避免改写示例代码里的方括号。 */
function transformOutsideCode(text: string, transform: (chunk: string) => string): string {
  const lines = text.split("\n");
  let fence: string | null = null;
  return lines
    .map((line) => {
      const fm = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fm) {
        const marker = fm[1]![0]!;
        if (!fence) fence = marker;
        else if (fence === marker) fence = null;
        return line;
      }
      if (fence) return line;
      let out = "";
      let i = 0;
      while (i < line.length) {
        const tick = line.indexOf("`", i);
        if (tick < 0) {
          out += transform(line.slice(i));
          break;
        }
        if (tick > i) out += transform(line.slice(i, tick));
        let end = tick;
        while (end < line.length && line[end] === "`") end++;
        const ticks = line.slice(tick, end);
        const close = line.indexOf(ticks, end);
        if (close < 0) {
          out += line.slice(tick);
          break;
        }
        out += line.slice(tick, close + ticks.length);
        i = close + ticks.length;
      }
      return out;
    })
    .join("\n");
}

export function collectNumberedMarks(text: string): Array<{ level: string; index: number }> {
  const out: Array<{ level: string; index: number }> = [];
  transformOutsideCode(text, (chunk) => {
    EVIDENCE_MARK_RE.lastIndex = 0;
    let m: RegExpExecArray | null = EVIDENCE_MARK_RE.exec(chunk);
    while (m) {
      const level = m[1] ?? "";
      const num = m[2] ?? "";
      if (NUMBERED_EVIDENCE_LEVELS.has(level) && num) {
        out.push({ level, index: Number(num) });
      }
      m = EVIDENCE_MARK_RE.exec(chunk);
    }
    return chunk;
  });
  return out;
}

/** 将切片内 1-based 的 `[C1]`/`[S2]`/`[M3]` 按确定性偏移 `+ offset` 重排为全页索引。 */
export function shiftSliceEvidenceMarks(text: string, offset: number): string {
  if (!text || offset === 0) return text;
  return transformOutsideCode(text, (chunk) =>
    chunk.replace(EVIDENCE_MARK_RE, (full, level: string, num: string) => {
      if (!NUMBERED_EVIDENCE_LEVELS.has(level) || !num) return full;
      return `[${level}${Number(num) + offset}]`;
    }),
  );
}

function escapeTableCell(value: string): string {
  return (
    value
      .replace(/\r?\n+/g, " ")
      .replace(/\|/g, "\\|")
      .trim() || "—"
  );
}

export function renderVersionSliceMarkdown(slice: VersionSlice, sourceOffset = 0): string {
  const blocks: string[] = [];
  const hasMatrixOrSummary = Boolean(slice.summary?.trim() || slice.matrix.length > 0);
  const notesTrimmed = slice.notes?.trim() ?? "";
  const notesHasHeading = /^###\s+版本差异\b/m.test(notesTrimmed);

  if (hasMatrixOrSummary || (notesTrimmed && !notesHasHeading)) {
    blocks.push(`### ${SLICE_HEADING}`);
  }
  if (slice.summary?.trim()) {
    blocks.push(shiftSliceEvidenceMarks(slice.summary.trim(), sourceOffset));
  }
  if (slice.matrix.length > 0) {
    const headers = ["维度", ...slice.versions.map(formatSliceVersionColumn)];
    const rows = slice.matrix.map((row) => [
      escapeTableCell(shiftSliceEvidenceMarks(row.aspect, sourceOffset)),
      ...slice.versions.map((ver) =>
        escapeTableCell(shiftSliceEvidenceMarks(row.cells[ver] ?? "—", sourceOffset)),
      ),
    ]);
    blocks.push(
      [
        `| ${headers.join(" | ")} |`,
        `| ${headers.map(() => "---").join(" | ")} |`,
        ...rows.map((cells) => `| ${cells.join(" | ")} |`),
      ].join("\n"),
    );
  }
  if (notesTrimmed) {
    blocks.push(shiftSliceEvidenceMarks(notesTrimmed, sourceOffset));
  }
  return blocks.join("\n\n").trim();
}

export interface ComposablePageInput {
  id: string;
  body: string;
  sources: readonly string[];
  verified?: readonly string[] | undefined;
}

export interface ComposedPage {
  body: string;
  sources: string[];
  verified: string[];
  sliceSourceOffset: number;
  sliceSourceCount: number;
  sliceMarkdown: string;
  hasSlice: boolean;
}

function findHeadingLine(lines: string[], re: RegExp): number {
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fm = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fm) {
      const marker = fm[1]![0]!;
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (!fence && re.test(line)) return i;
  }
  return -1;
}

/**
 * 唯一纯函数合成器：将 `.md` 主基线页面与可选 `wiki/slices/<id>.yaml` 合成为统一视图。
 * 无切片时原样透传；有切片时追加 `slice.sources`（偏移 `fm.sources.length`）并注入 `## 对照源码` 开头。
 */
export function composePageWithVersionSlice(
  page: ComposablePageInput,
  slice?: VersionSlice | null,
): ComposedPage {
  const baseSources = [...page.sources];
  const baseVerified = [...(page.verified ?? [])];
  if (!slice) {
    return {
      body: page.body,
      sources: baseSources,
      verified: baseVerified,
      sliceSourceOffset: baseSources.length,
      sliceSourceCount: 0,
      sliceMarkdown: "",
      hasSlice: false,
    };
  }
  if (slice.pageId !== page.id) {
    throw new Error(`切片 pageId「${slice.pageId}」与页面 id「${page.id}」不匹配`);
  }
  const offset = baseSources.length;
  const effectiveSources = [...baseSources, ...slice.sources];
  const effectiveVerified = [...new Set([...baseVerified, ...slice.verified])];
  const sliceMarkdown = renderVersionSliceMarkdown(slice, offset);
  if (!sliceMarkdown) {
    return {
      body: page.body,
      sources: effectiveSources,
      verified: effectiveVerified,
      sliceSourceOffset: offset,
      sliceSourceCount: slice.sources.length,
      sliceMarkdown: "",
      hasSlice: true,
    };
  }
  const lines = page.body.split("\n");
  const sourceH2 = findHeadingLine(lines, /^##\s+对照源码\s*$/);
  let effectiveBody: string;
  if (sourceH2 >= 0) {
    const before = lines.slice(0, sourceH2 + 1).join("\n");
    const after = lines
      .slice(sourceH2 + 1)
      .join("\n")
      .replace(/^\n+/, "");
    effectiveBody = after ? `${before}\n\n${sliceMarkdown}\n\n${after}` : `${before}\n\n${sliceMarkdown}\n`;
  } else {
    const autoH2 = findHeadingLine(lines, /^##\s+(?:参数定义（自动生成）|版本谱系)\s*$/);
    if (autoH2 >= 0) {
      const before = lines.slice(0, autoH2).join("\n").trimEnd();
      const after = lines.slice(autoH2).join("\n");
      effectiveBody = `${before}\n\n## 对照源码\n\n${sliceMarkdown}\n\n${after}`;
    } else {
      effectiveBody = `${page.body.trimEnd()}\n\n## 对照源码\n\n${sliceMarkdown}\n`;
    }
  }
  return {
    body: effectiveBody,
    sources: effectiveSources,
    verified: effectiveVerified,
    sliceSourceOffset: offset,
    sliceSourceCount: slice.sources.length,
    sliceMarkdown,
    hasSlice: true,
  };
}
