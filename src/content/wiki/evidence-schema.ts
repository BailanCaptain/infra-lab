import { z } from "zod";
import {
  createEvidenceViewController as createBaseEvidenceViewController,
  type ReaderPageEvidence,
} from "./evidence-controller";

export {
  type DiagramEvidenceGroup,
  type DiagramPinEvidence,
  type EvidenceEntry,
  type EvidenceLine,
  type EvidenceTarget,
  type EvidenceViewState,
  formatSeedPinLabel,
  formatSeedVersionLabel,
  type NormalizedLineRange,
  normalizeRequestedLineRange,
  type RawUnavailableReason,
  REPO_GITHUB,
  type ReaderPageEvidence,
  type RepoUnavailableReason,
  repoSourceUrl,
  resolveActiveEvidence,
  sortVersionLabels,
} from "./evidence-controller";

const safePositiveLine = z.number().int().safe().positive();
const safeNonNegativeCount = z.number().int().safe().nonnegative();

export const evidenceLineSchema = z
  .object({
    number: safePositiveLine,
    text: z.string(),
  })
  .strict();

export const repoUnavailableReasonSchema = z.enum([
  "invalid-commit",
  "missing-file",
  "out-of-range",
  "unknown-repo",
]);

export const rawUnavailableReasonSchema = z.enum([
  "missing-raw",
  "tampered-raw",
  "unpublished-raw",
  "out-of-range",
  "invalid-raw-ref",
]);

const hasValidOptionalRange = (v: { lineStart?: number | undefined; lineEnd?: number | undefined }) =>
  (v.lineStart === undefined) === (v.lineEnd === undefined) &&
  (v.lineStart === undefined || v.lineEnd! >= v.lineStart);

const repoEvidenceOkSchema = z
  .object({
    ref: z.string().min(1),
    kind: z.literal("repo"),
    status: z.literal("ok"),
    repo: z.string().min(1),
    commit: z.string().min(1),
    path: z.string().min(1),
    versionRefs: z.array(z.string()),
    lineStart: safePositiveLine,
    lineEnd: safeNonNegativeCount,
    totalLines: safeNonNegativeCount,
    lines: z.array(evidenceLineSchema),
    externalHref: z.string().nullable(),
  })
  .strict()
  .refine(
    (v) =>
      v.lines.length === 0
        ? v.lineStart === 1 && v.lineEnd === 0
        : v.lineEnd >= v.lineStart && v.lines.length === v.lineEnd - v.lineStart + 1,
    "ok 源码摘录行号范围必须与实际返回行数一致",
  );

const repoEvidenceUnavailableSchema = z
  .object({
    ref: z.string().min(1),
    kind: z.literal("repo"),
    status: z.literal("unavailable"),
    reason: repoUnavailableReasonSchema,
    repo: z.string().min(1),
    commit: z.string().min(1),
    path: z.string().min(1),
    versionRefs: z.array(z.string()),
    lineStart: safePositiveLine.optional(),
    lineEnd: safePositiveLine.optional(),
    totalLines: safeNonNegativeCount.optional(),
    externalHref: z.string().nullable(),
  })
  .strict()
  .refine(hasValidOptionalRange, "不可用条目的有效行范围必须成对且起止有序");

const rawEvidenceOkSchema = z
  .object({
    ref: z.string().min(1),
    kind: z.literal("raw"),
    status: z.literal("ok"),
    path: z.string().min(1),
    lineStart: safePositiveLine,
    lineEnd: safePositiveLine,
    totalLines: safeNonNegativeCount,
    lines: z.array(evidenceLineSchema),
    rawViewerHref: z.string().nullable(),
  })
  .strict()
  .refine(
    (v) => v.lineEnd >= v.lineStart && v.lines.length === v.lineEnd - v.lineStart + 1,
    "ok 原文摘录行号范围必须与实际返回行数一致",
  );

const rawEvidenceUnavailableSchema = z
  .object({
    ref: z.string().min(1),
    kind: z.literal("raw"),
    status: z.literal("unavailable"),
    reason: rawUnavailableReasonSchema,
    path: z.string().optional(),
    lineStart: safePositiveLine.optional(),
    lineEnd: safePositiveLine.optional(),
    totalLines: safeNonNegativeCount.optional(),
    rawViewerHref: z.string().nullable(),
  })
  .strict()
  .refine(hasValidOptionalRange, "不可用条目的有效行范围必须成对且起止有序");

const urlEvidenceSchema = z
  .object({
    ref: z.string().min(1),
    kind: z.literal("url"),
    status: z.literal("external"),
    externalHref: z.string().min(1),
  })
  .strict();

export const evidenceEntrySchema = z.union([
  repoEvidenceOkSchema,
  repoEvidenceUnavailableSchema,
  rawEvidenceOkSchema,
  rawEvidenceUnavailableSchema,
  urlEvidenceSchema,
]);

export const diagramPinEvidenceSchema = z
  .object({
    pinIndex: z.number().int().nonnegative(),
    ref: z.string().min(1),
    symbols: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const diagramEvidenceGroupSchema = z
  .object({
    diagramId: z.string().min(1),
    caption: z.string(),
    pins: z.array(diagramPinEvidenceSchema),
  })
  .strict();

export const readerPageEvidenceSchema = z
  .object({
    version: z.literal(1),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    pageId: z.string().min(1),
    pageSources: z.array(z.string()),
    diagrams: z.array(diagramEvidenceGroupSchema),
    entries: z.record(z.string(), evidenceEntrySchema),
  })
  .strict();

export function createEvidenceViewController(deps: {
  loadPageEvidence: (pageId: string, revision: string) => Promise<ReaderPageEvidence>;
}) {
  return createBaseEvidenceViewController({
    ...deps,
    validate: (input) => readerPageEvidenceSchema.parse(input),
  });
}
