/**
 * Dedicated active-surface retired-version validator (separate from `fact-disposition.ts`'s `retiredWindowRegex()`).
 *
 * The retired entries in wiki/versions.json drive checks for the v0.34.0/main window.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseVersionSlice,
  type VersionSlice,
  validateSliceActiveWindow,
} from "../../src/content/wiki/slices";
import type { LoadedDiagram } from "./diagrams";
import type { PageProblem, WikiPage } from "./pages";
import { VERSION_REGISTRY, type VersionRegistry } from "./versions";

const DEFAULT_EXCEPTION_C_FILES = new Set<string>([
  "sources/ascend-910b3-measured-baseline.md",
  "diagrams/acl-graph-fig-910b3-u090-oom-and-tp-growth.yaml",
  "diagrams/afa-fig-kv-interleaved-contiguous-tax.yaml",
  "diagrams/ep-fig-910b3-moe-vs-dense-and-ep8.yaml",
  "diagrams/pd-fig-910b3-short-prompt-and-eager-trap.yaml",
  "diagrams/tp-fig-910b3-negative-scaling.yaml",
  "diagrams/roofline-ceiling-and-shift.yaml",
]);

const DEFAULT_EXCEPTION_C_ALLOWED_SHAS = ["c09d3e20", "ced6857a", "8d6180e2"] as const;

const DEFAULT_EXCEPTION_B_PROVENANCE_FILES = new Set<string>(["sources/glm-5-3-flash-baseline.md"]);

const MIGRATION_NOTE_ALLOWLIST_FILES = new Set<string>([
  "concepts/v034-release-baseline.md",
  "concepts/dynamic-chunked-pp.md",
]);

const URL_TOKEN_RE = /https?:\/\/[^\s"'`)\]>]+/gi;
const MIGRATION_LINE_ALLOW_RE =
  /(?:从\s*`?v0\.\d+(?:\.\d+)?(?:rc\d*)?`?.*(?:迁入|升级|迁移)|升级迁移|迁移说明|退市说明|已退市|已(?:在|于)?\s*(?:`?v0\.\d+(?:\.\d+)?`?\s*)?移除|移除说明|历史快照|历史镜像\s*`?db701c1f`?|历史绑定镜像\s*`?db701c1f`?|镜像构建参数为\s*`?VLLM_TAG=v0\.\d+)/i;
const MIGRATION_HEADING_RE = /^#{2,4}\s+.*(?:迁移|升级|历史|移除|退市|变更记录|vs\s*v0\.\d+|历史基线)/i;
const SVG_TEXT_NODE_RE = /<(?:text|tspan)\b[^>]*>([\s\S]*?)<\/(?:text|tspan)>/gi;

function normalizeRel(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^wiki\//, "");
}

function tightenProseVersionPattern(rawPattern: string): string {
  // Require explicit `v` prefix on prose scanning so bare decimals like `0.30` / `0.32` never false-positive.
  return rawPattern.replace(/^v\?/, "v");
}

function buildRetiredMatchers(reg: VersionRegistry): {
  readonly retiredRefs: ReadonlySet<string>;
  readonly versionRe: RegExp;
  readonly shaRe: RegExp | null;
} {
  // Derive active SHAs strictly from `reg.activeWindow` (never stale/retired entries lingering in `reg.versions`).
  const activeShas = new Set<string>();
  for (const activeRef of reg.activeWindow) {
    const entry = reg.versions[activeRef];
    if (!entry) continue;
    for (const sha of Object.values(entry.repos)) activeShas.add(sha.slice(0, 8).toLowerCase());
  }
  for (const sha of Object.values(reg.exceptions.rfork.repos)) activeShas.add(sha.slice(0, 8).toLowerCase());
  for (const sha of Object.values(reg.exceptions.rfork.archivePins))
    activeShas.add(sha.slice(0, 8).toLowerCase());
  for (const sha of Object.values(reg.exceptions["glm-5-3-flash"].repos))
    activeShas.add(sha.slice(0, 8).toLowerCase());

  const retiredRefs = new Set<string>();
  const verParts: string[] = [];
  const shaParts: string[] = [];
  for (const entry of reg.retired) {
    retiredRefs.add(entry.ref);
    verParts.push(tightenProseVersionPattern(entry.versionPattern));
    for (const sha of entry.matchShas) {
      const lower = sha.toLowerCase();
      if (activeShas.has(lower.slice(0, 8))) continue;
      const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const tailLen = Math.max(0, 40 - lower.length);
      shaParts.push(tailLen > 0 ? `${escaped}[0-9a-f]{0,${tailLen}}` : escaped);
    }
  }
  return {
    retiredRefs,
    // Allow sentence-ending period (e.g. `使用 v0.30.0.`) while preventing partial match on `v0.30.1`.
    versionRe: new RegExp(`(?<![A-Za-z0-9_])(?:${verParts.join("|")})(?![A-Za-z0-9_]|\\.\\d)`, "i"),
    shaRe: shaParts.length ? new RegExp(`\\b(?:${shaParts.join("|")})\\b`, "i") : null,
  };
}

function buildExceptionCAllowedShaPrefixes(reg: VersionRegistry): ReadonlySet<string> {
  const excC = reg.exceptions["ascend-910b3-measured"];
  if (!excC) return new Set<string>();
  const out = new Set<string>(DEFAULT_EXCEPTION_C_ALLOWED_SHAS);
  for (const sha of Object.values(excC.repos)) out.add(sha.slice(0, 8).toLowerCase());
  for (const sha of excC.allowedShas ?? []) out.add(sha.slice(0, 8).toLowerCase());
  return out;
}

function findDisallowedSha(
  text: string,
  shaRe: RegExp | null,
  allowedPrefixes?: ReadonlySet<string>,
): string | null {
  if (!shaRe) return null;
  const globalRe = new RegExp(shaRe.source, "gi");
  let m = globalRe.exec(text);
  while (m !== null) {
    const prefix = m[0].slice(0, 8).toLowerCase();
    if (!allowedPrefixes || !allowedPrefixes.has(prefix)) {
      return m[0].slice(0, 8);
    }
    m = globalRe.exec(text);
  }
  return null;
}

function findRetiredVersionHit(
  text: string,
  versionRe: RegExp,
  allowMigrationLines: boolean,
  allowMigrationSections = false,
): string | null {
  let inMigrationSection = false;
  let migrationSectionLevel = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const headingMatch = /^(#{2,4})\s+/.exec(rawLine);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      if (allowMigrationSections && MIGRATION_HEADING_RE.test(rawLine)) {
        inMigrationSection = true;
        migrationSectionLevel = level;
      } else if (inMigrationSection && level <= migrationSectionLevel) {
        inMigrationSection = false;
      }
    }
    if (inMigrationSection) continue;
    if (allowMigrationLines && MIGRATION_LINE_ALLOW_RE.test(rawLine)) continue;
    const scrubbed = rawLine.replace(URL_TOKEN_RE, " ");
    const m = versionRe.exec(scrubbed);
    if (m) return m[0];
  }
  return null;
}

function extractSvgVisibleText(svgSource: string): string {
  const chunks: string[] = [];
  SVG_TEXT_NODE_RE.lastIndex = 0;
  let m = SVG_TEXT_NODE_RE.exec(svgSource);
  while (m !== null) {
    const stripped = m[1]!.replace(/<[^>]+>/g, " ").trim();
    if (stripped) chunks.push(stripped);
    m = SVG_TEXT_NODE_RE.exec(svgSource);
  }
  return chunks.join("\n");
}

export interface RetiredSurfaceValidationOptions {
  readonly registry?: VersionRegistry;
  readonly extraProtectedFiles?: readonly string[];
  /** Optional `wikiRoot` used to inspect diagram SVG `<text>`/`<tspan>` visible labels. */
  readonly wikiRoot?: string;
  /** Optional owning-page verified map (`pageId -> verified[]`) for slice main-only protection. */
  readonly pageVerifiedById?: ReadonlyMap<string, readonly string[]>;
}

function buildExceptionCSet(reg: VersionRegistry, extra?: readonly string[]): Set<string> {
  const out = new Set<string>();
  const excC = reg.exceptions["ascend-910b3-measured"];
  if (excC) {
    for (const f of DEFAULT_EXCEPTION_C_FILES) out.add(f);
    for (const f of excC.protectedFiles ?? []) out.add(normalizeRel(f));
  }
  for (const f of extra ?? []) out.add(normalizeRel(f));
  return out;
}

export function validateRetiredSurfacePages(
  pages: readonly WikiPage[],
  opts: RetiredSurfaceValidationOptions = {},
): PageProblem[] {
  const reg = opts.registry ?? VERSION_REGISTRY;
  const { retiredRefs, versionRe, shaRe } = buildRetiredMatchers(reg);
  const excCFiles = buildExceptionCSet(reg, opts.extraProtectedFiles);
  const excCAllowedShas = buildExceptionCAllowedShaPrefixes(reg);
  const problems: PageProblem[] = [];

  for (const page of pages) {
    const rel = normalizeRel(page.file);
    if (rel.startsWith("raw/")) continue;

    for (const ref of page.fm.verified) {
      if (retiredRefs.has(ref)) {
        problems.push({
          file: rel,
          rule: "retired-version-surface",
          message: `verified 仍保留已退市版本「${ref}」`,
        });
      }
    }

    const isExcC = excCFiles.has(rel);
    const allowedShas = isExcC ? excCAllowedShas : undefined;

    if (shaRe) {
      for (const src of page.fm.sources) {
        const badSha = findDisallowedSha(src, shaRe, allowedShas);
        if (badSha) {
          problems.push({
            file: rel,
            rule: "retired-version-surface",
            message: `sources 仍引用已退市提交「${badSha}」（${src}）`,
          });
        }
      }
      const bodySha = findDisallowedSha(page.body.replace(URL_TOKEN_RE, " "), shaRe, allowedShas);
      if (bodySha) {
        problems.push({
          file: rel,
          rule: "retired-version-surface",
          message: `正文仍引用已退市提交「${bodySha}」`,
        });
      }
    }

    if (isExcC) continue;

    if (page.fm.title) {
      const titleHit = findRetiredVersionHit(
        page.fm.title,
        versionRe,
        MIGRATION_NOTE_ALLOWLIST_FILES.has(rel) || DEFAULT_EXCEPTION_B_PROVENANCE_FILES.has(rel),
      );
      if (titleHit) {
        problems.push({
          file: rel,
          rule: "retired-version-surface",
          message: `frontmatter title 出现已退市版本标识「${titleHit}」`,
        });
      }
      const titleSha = findDisallowedSha(page.fm.title.replace(URL_TOKEN_RE, " "), shaRe, allowedShas);
      if (titleSha) {
        problems.push({
          file: rel,
          rule: "retired-version-surface",
          message: `frontmatter title 仍引用已退市提交「${titleSha}」`,
        });
      }
    }

    if (page.fm.summary) {
      const summaryHit = findRetiredVersionHit(
        page.fm.summary,
        versionRe,
        MIGRATION_NOTE_ALLOWLIST_FILES.has(rel) || DEFAULT_EXCEPTION_B_PROVENANCE_FILES.has(rel),
      );
      if (summaryHit) {
        problems.push({
          file: rel,
          rule: "retired-version-surface",
          message: `frontmatter summary 出现已退市版本标识「${summaryHit}」`,
        });
      }
      const summarySha = findDisallowedSha(page.fm.summary.replace(URL_TOKEN_RE, " "), shaRe, allowedShas);
      if (summarySha) {
        problems.push({
          file: rel,
          rule: "retired-version-surface",
          message: `frontmatter summary 仍引用已退市提交「${summarySha}」`,
        });
      }
    }

    const allowMigrationSections =
      MIGRATION_NOTE_ALLOWLIST_FILES.has(rel) || DEFAULT_EXCEPTION_B_PROVENANCE_FILES.has(rel);
    const verHit = findRetiredVersionHit(page.body, versionRe, true, allowMigrationSections);
    if (verHit) {
      problems.push({
        file: rel,
        rule: "retired-version-surface",
        message: `活跃正文出现已退市版本标识「${verHit}」（不在迁移/历史例外白名单中）`,
      });
    }
  }
  return problems;
}

export function validateRetiredSurfaceSlices(
  slices: ReadonlyArray<{ readonly file: string; readonly slice: VersionSlice }>,
  opts: RetiredSurfaceValidationOptions = {},
): PageProblem[] {
  const reg = opts.registry ?? VERSION_REGISTRY;
  const { retiredRefs, versionRe, shaRe } = buildRetiredMatchers(reg);
  const excCFiles = buildExceptionCSet(reg, opts.extraProtectedFiles);
  const excCAllowedShas = buildExceptionCAllowedShaPrefixes(reg);
  const exceptionCols = [reg.exceptions.rfork.ref];
  const problems: PageProblem[] = [];

  for (const { file, slice } of slices) {
    const rel = normalizeRel(file);
    const isExcC = excCFiles.has(rel);
    const pageVerified = opts.pageVerifiedById?.get(slice.pageId);

    for (const msg of validateSliceActiveWindow(slice, reg.activeWindow, exceptionCols, {
      ...(pageVerified ? { pageVerified } : {}),
      baselineRef: reg.baseline,
    })) {
      problems.push({ file: rel, rule: "slice-active-window", message: msg });
    }
    for (const ref of [...slice.versions, ...slice.verified, slice.baseline]) {
      if (retiredRefs.has(ref)) {
        problems.push({
          file: rel,
          rule: "retired-version-surface",
          message: `切片仍声明已退市版本「${ref}」`,
        });
      }
    }
    if (shaRe) {
      for (const src of slice.sources) {
        const badSha = findDisallowedSha(src, shaRe, isExcC ? excCAllowedShas : undefined);
        if (badSha) {
          problems.push({
            file: rel,
            rule: "retired-version-surface",
            message: `切片 sources 仍引用已退市提交「${badSha}」`,
          });
        }
      }
    }
    if (isExcC) continue;
    const textBlocks = [
      slice.summary ?? "",
      slice.notes ?? "",
      ...slice.matrix.flatMap((row) => [row.aspect, ...Object.values(row.cells)]),
    ].join("\n");
    const verHit = findRetiredVersionHit(textBlocks, versionRe, true);
    if (verHit) {
      problems.push({
        file: rel,
        rule: "retired-version-surface",
        message: `切片正文出现已退市版本标识「${verHit}」`,
      });
    }
  }
  return problems;
}

export function validateRetiredSurfaceDiagrams(
  diagrams: ReadonlyMap<string, LoadedDiagram>,
  opts: RetiredSurfaceValidationOptions = {},
): PageProblem[] {
  const reg = opts.registry ?? VERSION_REGISTRY;
  const { versionRe, shaRe } = buildRetiredMatchers(reg);
  const excCFiles = buildExceptionCSet(reg, opts.extraProtectedFiles);
  const excCAllowedShas = buildExceptionCAllowedShaPrefixes(reg);
  const problems: PageProblem[] = [];

  for (const diag of diagrams.values()) {
    const rel = normalizeRel(diag.specFile);
    const isExcC = excCFiles.has(rel);

    if (shaRe) {
      for (const pin of diag.spec.pins ?? []) {
        const badSha = findDisallowedSha(pin.source, shaRe, isExcC ? excCAllowedShas : undefined);
        if (badSha) {
          problems.push({
            file: rel,
            rule: "retired-version-surface",
            message: `图源码锚点仍引用已退市提交「${badSha}」（${pin.source}）`,
          });
        }
      }
    }
    if (isExcC) continue;
    const captionHit = diag.spec.caption ? findRetiredVersionHit(diag.spec.caption, versionRe, true) : null;
    if (captionHit) {
      problems.push({
        file: rel,
        rule: "retired-version-surface",
        message: `图注出现已退市版本标识「${captionHit}」`,
      });
    }
    const captionSha = diag.spec.caption
      ? findDisallowedSha(diag.spec.caption.replace(URL_TOKEN_RE, " "), shaRe, undefined)
      : null;
    if (captionSha) {
      problems.push({
        file: rel,
        rule: "retired-version-surface",
        message: `图注仍引用已退市提交「${captionSha}」`,
      });
    }
    if (opts.wikiRoot && diag.svgFile) {
      const svgAbs = join(opts.wikiRoot, diag.svgFile);
      if (existsSync(svgAbs)) {
        const visibleText = extractSvgVisibleText(readFileSync(svgAbs, "utf8"));
        const svgHit = findRetiredVersionHit(visibleText, versionRe, true);
        if (svgHit) {
          problems.push({
            file: normalizeRel(diag.svgFile),
            rule: "retired-version-surface",
            message: `SVG 可见文案出现已退市版本标识「${svgHit}」`,
          });
        }
      }
    }
  }
  return problems;
}

export function validateActiveSurfaceRetiredVersions(
  wikiRoot: string,
  pages: readonly WikiPage[],
  diagrams: ReadonlyMap<string, LoadedDiagram>,
  opts: RetiredSurfaceValidationOptions = {},
): PageProblem[] {
  const pageVerifiedById = new Map<string, readonly string[]>();
  for (const page of pages) {
    pageVerifiedById.set(page.fm.id, page.fm.verified);
  }
  const mergedOpts: RetiredSurfaceValidationOptions = {
    ...opts,
    wikiRoot: opts.wikiRoot ?? wikiRoot,
    pageVerifiedById: opts.pageVerifiedById ?? pageVerifiedById,
  };
  const problems: PageProblem[] = [];
  problems.push(...validateRetiredSurfacePages(pages, mergedOpts));

  const slicesDir = join(wikiRoot, "slices");
  if (existsSync(slicesDir)) {
    const loadedSlices: Array<{ file: string; slice: VersionSlice }> = [];
    for (const name of readdirSync(slicesDir).sort()) {
      if (!name.endsWith(".yaml")) continue;
      const rel = `slices/${name}`;
      try {
        const slice = parseVersionSlice(readFileSync(join(slicesDir, name), "utf8"));
        loadedSlices.push({ file: rel, slice });
      } catch (err) {
        problems.push({
          file: rel,
          rule: "slice-invalid",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
    problems.push(...validateRetiredSurfaceSlices(loadedSlices, mergedOpts));
  }

  problems.push(...validateRetiredSurfaceDiagrams(diagrams, mergedOpts));
  return problems;
}
