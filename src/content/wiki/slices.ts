/**
 * 外部版本切片（`wiki/slices/<id>.yaml`）单一真相源与纯函数合成器。
 *
 * - 版本窗口与列标签统一派生自 `wiki/versions.json`，消除跨文件硬编码；
 * - 同时支持既有全列 `cells` 格式与稀疏增量（Sparse Delta：`baseline` + `deltas`）格式：
 *   解析时按 `versions` 顺序确定性前向继承未变列（缺失基线前或 `"—"` 延续 `"—"`，非空值延续 `同 <版本>` 且不重复证据角标），
 *   并物化 `row.cells` 以保持全部下游调用方 100% 兼容；无跨版本分叉的页面无需切片文件。
 */
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import versionsData from "../../../wiki/versions.json" with { type: "json" };
import { EVIDENCE_MARK_RE, NUMBERED_EVIDENCE_LEVELS } from "./evidenceMarks";
import { ID_RE, isSourceRef } from "./schema";

export const DEFAULT_SLICE_BASELINE: string = versionsData.baseline;

export const V2_VERSION_WINDOW: readonly string[] = [...versionsData.activeWindow];

const BASE_VERSION_COLUMN_LABELS: Readonly<Record<string, string>> = Object.freeze({
  [versionsData.exceptions.rfork.ref]: versionsData.exceptions.rfork.label,
  ...Object.fromEntries(Object.entries(versionsData.versions).map(([ref, entry]) => [ref, entry.label])),
});

const SHORT_VERSION_LABELS: Readonly<Record<string, string>> = Object.freeze({
  [versionsData.exceptions.rfork.ref]: versionsData.exceptions.rfork.shortLabel,
  ...Object.fromEntries(Object.entries(versionsData.versions).map(([ref, entry]) => [ref, entry.shortLabel])),
});

export const SLICE_DIR = "slices";
export const SLICE_HEADING = "版本差异";

export function sliceRelPath(pageId: string): string {
  return `${SLICE_DIR}/${pageId}.yaml`;
}

export function formatSliceShortLabel(ref: string): string {
  return SHORT_VERSION_LABELS[ref] ?? ref.replace(/^releases\//, "");
}

export function formatSliceVersionColumn(ref: string, baseline = DEFAULT_SLICE_BASELINE): string {
  const baseLabel = BASE_VERSION_COLUMN_LABELS[ref] ?? ref.replace(/^releases\//, "");
  if (ref === baseline) {
    return `${baseLabel.replace(/（预览）$/, "")}（主基线）`;
  }
  return baseLabel;
}

export const VERSION_COLUMN_LABELS: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    V2_VERSION_WINDOW.map((ref) => [ref, formatSliceVersionColumn(ref, DEFAULT_SLICE_BASELINE)]),
  ),
);

const sourceRefField = z
  .string()
  .refine(
    isSourceRef,
    "slice sources 每项必须是 repo@commit:path#L起-L止、HTTP(S) URL 或带行号的 raw 快照引用",
  );

const nonEmptyCellString = z
  .string()
  .refine((val) => val.trim().length > 0, "稀疏切片单元格不能为空白字符串");

const legacySliceMatrixRowSchema = z
  .object({
    aspect: z.string().min(1),
    cells: z.record(z.string().min(1), z.string()),
  })
  .strict();

const sparseSliceMatrixRowSchema = z
  .object({
    aspect: z.string().min(1),
    baseline: nonEmptyCellString,
    deltas: z.record(z.string().min(1), nonEmptyCellString).optional(),
  })
  .strict();

export const sliceMatrixRowSchema = z.union([legacySliceMatrixRowSchema, sparseSliceMatrixRowSchema]);

export type SliceMatrixRowInput = z.infer<typeof sliceMatrixRowSchema>;

export interface SliceMatrixRow {
  aspect: string;
  cells: Record<string, string>;
  baseline?: string | undefined;
  deltas?: Record<string, string> | undefined;
  sparse?: boolean | undefined;
}

const ABSENT_MARK = "—";
const isAbsentCell = (value: string): boolean => {
  const t = value.trim();
  return t === ABSENT_MARK || t === "-";
};

/**
 * 稀疏增量行确定性前向物化：
 * - 按 `versions` 左到右扫描；首次出现定义列之前默认 `"—"`；
 * - 命中 `baselineRef` 时取 `deltas[baselineRef] ?? baselineValue`；
 * - 后续省略列：若上一有效状态为 `"—"` 则继续输出 `"—"`，否则输出 `同 <最后变化版本短名>`（不重复证据角标）；
 * - 若后续显式写入 `"—"` 则重置为缺失状态。
 */
export function resolveSparseMatrixRowCells(
  versions: readonly string[],
  baselineRef: string,
  baselineValue: string,
  deltas?: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const cells: Record<string, string> = {};
  let hasSeenDefined = false;
  let lastVal = ABSENT_MARK;
  let lastChangedRef: string | null = null;

  for (const ver of versions) {
    const explicit = deltas && Object.hasOwn(deltas, ver) ? deltas[ver] : undefined;
    if (ver === baselineRef || explicit !== undefined) {
      const value = ver === baselineRef ? (explicit ?? baselineValue) : explicit!;
      cells[ver] = value;
      hasSeenDefined = true;
      if (isAbsentCell(value)) {
        lastVal = ABSENT_MARK;
        lastChangedRef = null;
      } else {
        lastVal = value;
        lastChangedRef = ver;
      }
      continue;
    }

    if (!hasSeenDefined || isAbsentCell(lastVal) || !lastChangedRef) {
      cells[ver] = ABSENT_MARK;
    } else {
      cells[ver] = `同 ${formatSliceShortLabel(lastChangedRef)}`;
    }
  }
  return cells;
}

const rawVersionSliceSchema = z
  .object({
    pageId: z.string().regex(ID_RE, "pageId 必须为小写连字符 ID"),
    baseline: z.string().min(1).default(DEFAULT_SLICE_BASELINE),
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
    const versionSet = new Set<string>();
    slice.versions.forEach((ver, idx) => {
      if (versionSet.has(ver)) {
        ctx.addIssue({
          code: "custom",
          path: ["versions", idx],
          message: `versions 包含重复版本「${ver}」`,
        });
      }
      versionSet.add(ver);
    });
    if (!versionSet.has(slice.baseline)) {
      ctx.addIssue({
        code: "custom",
        path: ["baseline"],
        message: `baseline「${slice.baseline}」不在 versions 列表（${slice.versions.join("、")}）中`,
      });
    }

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
      if ("cells" in row) {
        for (const [ver, cell] of Object.entries(row.cells)) {
          if (!versionSet.has(ver)) {
            ctx.addIssue({
              code: "custom",
              path: ["matrix", idx, "cells", ver],
              message: `矩阵列「${ver}」不在 versions 列表（${slice.versions.join("、")}）中`,
            });
          }
          checkText(cell, ["matrix", idx, "cells", ver]);
        }
      } else {
        checkText(row.baseline, ["matrix", idx, "baseline"]);
        for (const [ver, cell] of Object.entries(row.deltas ?? {})) {
          if (!versionSet.has(ver)) {
            ctx.addIssue({
              code: "custom",
              path: ["matrix", idx, "deltas", ver],
              message: `稀疏增量列「${ver}」不在 versions 列表（${slice.versions.join("、")}）中`,
            });
          }
          checkText(cell, ["matrix", idx, "deltas", ver]);
        }
      }
    });
  });

export const versionSliceSchema = rawVersionSliceSchema.transform((slice) => ({
  ...slice,
  matrix: slice.matrix.map((row): SliceMatrixRow => {
    if ("cells" in row) {
      return { aspect: row.aspect, cells: row.cells };
    }
    return {
      aspect: row.aspect,
      baseline: row.baseline,
      ...(row.deltas ? { deltas: row.deltas } : {}),
      sparse: true,
      cells: resolveSparseMatrixRowCells(slice.versions, slice.baseline, row.baseline, row.deltas),
    };
  }),
}));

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
    const headers = ["维度", ...slice.versions.map((ver) => formatSliceVersionColumn(ver, slice.baseline))];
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
