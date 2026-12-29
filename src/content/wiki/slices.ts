/**
 * 外部版本切片（`wiki/slices/<id>.yaml`）单一真相源与纯函数合成器。
 *
 * - 使用阅读器双版本窗口，列标签来自 `wiki/versions.json`；
 * - 同时支持既有全列 `cells` 格式与稀疏增量（Sparse Delta：`baseline` + `deltas`）格式：
 *   解析时按 `versions` 顺序确定性前向继承未变列（缺失基线前或 `"—"` 延续 `"—"`，非空值延续 `同 <版本>` 且不重复证据角标），
 *   并物化 `row.cells` 以保持全部下游调用方 100% 兼容；无跨版本分叉的页面无需切片文件。
 */
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import versionsData from "../../../wiki/versions.json" with { type: "json" };
import { EVIDENCE_MARK_RE, NUMBERED_EVIDENCE_LEVELS } from "./evidenceMarks";
import { ID_RE, isSourceRef } from "./schema";
import { BASELINE_VERIFIED_TAG, WIKI_VERSION_WINDOW } from "./versionWindow";

export const DEFAULT_SLICE_BASELINE: string = BASELINE_VERIFIED_TAG;

export const V2_VERSION_WINDOW: readonly string[] = WIKI_VERSION_WINDOW;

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
  return ref === DEFAULT_SLICE_BASELINE ? formatSliceShortLabel(ref) : baseLabel;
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
  const isRforkPage = page.id === "rfork" || page.id.startsWith("rfork-");
  const baseIsMainOnly = !isRforkPage && baseVerified.length > 0 && baseVerified.every((r) => r === "main");
  const sliceVerifiedFiltered = baseIsMainOnly ? slice.verified.filter((r) => r === "main") : slice.verified;
  const effectiveVerified = [...new Set([...baseVerified, ...sliceVerifiedFiltered])];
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

export interface PageVersionAvailability {
  /** 是否在当前主基线（如 releases/v0.34.0）可用 */
  readonly baselineAvailable: boolean;
  /** 是否仅在 main 分支可用（未在基线发布分支验证可用） */
  readonly mainOnly: boolean;
  /** 过滤退市版本后的活跃已核验 ref 列表 */
  readonly activeVerified: readonly string[];
  /** 检测到的非现役/已退市 ref 列表（仅供校验器告警，不向上游透传） */
  readonly retiredVerified: readonly string[];
  /** 合成后的净现役 verified 列表（不含已退市 ref） */
  readonly effectiveVerified: readonly string[];
}

/**
 * 校验切片显式声明的 `versions`、`baseline` 与 `verified` 是否与现役 `activeWindow` 一致（允许显式例外列如 `rfork:main`）。
 */
export function validateSliceActiveWindow(
  slice: Pick<VersionSlice, "baseline" | "versions" | "verified"> & { readonly pageId?: string },
  activeWindow: readonly string[] = V2_VERSION_WINDOW,
  exceptionColumnRefs: readonly string[] = [versionsData.exceptions.rfork.ref],
  opts?: { readonly pageVerified?: readonly string[]; readonly baselineRef?: string },
): string[] {
  const activeSet = new Set(activeWindow);
  const isRforkSlice = Boolean(
    slice.pageId && (slice.pageId === "rfork" || slice.pageId.startsWith("rfork-")),
  );
  const allowedCols = new Set(isRforkSlice ? [...activeWindow, ...exceptionColumnRefs] : [...activeWindow]);
  const issues: string[] = [];

  if (!allowedCols.has(slice.baseline)) {
    issues.push(`切片 baseline「${slice.baseline}」不在现役版本窗口（${activeWindow.join("、")}）中`);
  }
  const pageIsMainOnly = Boolean(
    !isRforkSlice &&
      opts?.pageVerified &&
      opts.pageVerified.length > 0 &&
      opts.pageVerified.every((ref) => ref === "main"),
  );
  if (
    slice.baseline === "main" &&
    !isRforkSlice &&
    !pageIsMainOnly &&
    activeWindow.some((v) => v !== "main")
  ) {
    issues.push(
      `非 RFork / 非 main-only 切片不应使用 baseline: main（期望基线 ${opts?.baselineRef ?? activeWindow[0] ?? "releases/v0.34.0"}）`,
    );
  }
  for (const ver of slice.versions) {
    if (!allowedCols.has(ver)) {
      issues.push(`切片 versions 包含非现役版本「${ver}」（现役窗口：${activeWindow.join("、")}）`);
    }
  }
  const declaredActive = slice.versions.filter((v) => activeSet.has(v));
  const expectedActive = activeWindow.filter((v) => slice.versions.includes(v));
  const allowRforkColumnBypass = isRforkSlice && slice.versions.some((v) => exceptionColumnRefs.includes(v));
  if (declaredActive.length !== activeWindow.length && !allowRforkColumnBypass) {
    const missing = activeWindow.filter((v) => !slice.versions.includes(v));
    if (missing.length > 0) {
      issues.push(`切片 versions 缺少现役窗口列：${missing.join("、")}`);
    }
  } else if (declaredActive.join("|") !== expectedActive.join("|")) {
    issues.push(`切片 versions 顺序偏离现役窗口（期望 ${activeWindow.join(" → ")}）`);
  }
  for (const ref of slice.verified) {
    if (!activeSet.has(ref)) {
      issues.push(`切片 verified 包含非现役版本「${ref}」`);
    } else if (pageIsMainOnly && ref !== "main") {
      issues.push(`main-only 页面切片 verified 不得重新注入非 main 版本「${ref}」`);
    }
  }
  return issues;
}

/**
 * 在不泄漏已退市 ref 的前提下，准确区分页面属于“基线可用”还是“仅 main 可用”。
 * 同时防止陈旧切片把 `baseline` 静默重新注入到 `main`-only 页面。
 */
export function classifyPageVersionAvailability(
  page: Pick<ComposablePageInput, "verified">,
  slice?: Pick<VersionSlice, "verified" | "matrix" | "baseline"> | null,
  activeWindow: readonly string[] = V2_VERSION_WINDOW,
  baselineRef: string = DEFAULT_SLICE_BASELINE,
): PageVersionAvailability {
  const activeSet = new Set(activeWindow);
  const baseVerified = page.verified ?? [];
  const baseActive = baseVerified.filter((r) => activeSet.has(r));
  const pageIsMainOnly = baseActive.length > 0 && baseActive.every((r) => r === "main");

  const combinedRaw = [...new Set([...baseVerified, ...(slice?.verified ?? [])])];
  const retiredVerified = combinedRaw.filter((r) => !activeSet.has(r));
  const rawActive = combinedRaw.filter((r) => activeSet.has(r));
  // 若页面本身明确仅标注 `verified: ["main"]`，禁止切片的 verified 并集静默把 baseline 注回。
  const effectiveVerified = pageIsMainOnly ? rawActive.filter((r) => r === "main") : rawActive;
  const baselineAvailable = effectiveVerified.includes(baselineRef);
  const mainOnly = !baselineAvailable && effectiveVerified.includes("main");

  return {
    baselineAvailable,
    mainOnly,
    activeVerified: effectiveVerified,
    retiredVerified,
    effectiveVerified,
  };
}
