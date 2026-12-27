import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import {
  type LockedEvidenceSnapshot,
  readLockedEvidenceSnapshot,
  readReaderSnapshot,
  readReaderSnapshotWithEvidenceLock,
  type SnapshotReadOptions,
} from "../../server/snapshot";
import type { buildHardwareDeployHrefFromCommand as BuildHardwareDeployHrefFn } from "../../src/app/model/hardwareDeployOverlay";
import {
  buildConstellationLayout,
  CONSTELLATION_SOLVER_VERSION,
  computeConstellationInputHash,
  DEFAULT_PARAM_HUB_IDS,
} from "../../src/app/wiki/causalConstellationLayout";
import { inferFenceHardwareFamily } from "../../src/app/wiki/inferHardwareFamily";
import {
  extractSingleVllmServeCandidate,
  isValidSingleServeModelName,
  SHELL_FENCE_LANGUAGES,
} from "../../src/app/wiki/serveFenceSyntax";
import { textFenceAsCalc } from "../../src/content/wiki/calc";
import { ALLOWED_TAGS, allowedAttribute, decodeXmlEntities } from "../../src/content/wiki/diagram-sanitize";
import { packCompiledNode } from "../../src/content/wiki/hast-pack";
import { deriveParamDisplayTitle, pageDisplayTitle } from "../../src/content/wiki/param-display";
import {
  type CompiledNode,
  extractReaderGraph,
  type PageType,
  type RegistryEntry,
  type WikiGraphEdge,
} from "../../src/content/wiki/schema";
import { SLICE_DIR } from "../../src/content/wiki/slices";
import {
  encodeTieredSearchIndex,
  SEARCH_SHARD_COUNT,
  searchShardBucketHex,
} from "../../src/content/wiki/tiered-index";
import { buildToc } from "../../src/content/wiki/toc";
import { TRUSTED_SVG_SCOPE_PLACEHOLDER } from "../../src/content/wiki/trusted-svg";
import type { UnifiedAscendParamEntry } from "../../src/sim/catalog/unifiedAscendCatalog";
import type { parseVllmServeCommand as ParseVllmServeCommandFn } from "../../src/sim/doctor/cliParser";
import type { RuleVersion } from "../../src/sim/rules/types";
import { DIAGRAM_DIR, diagramRefs } from "./diagrams";
import { buildAllLockedEvidence, getPageEvidenceCached, publishedRawPathsAsync } from "./evidence";
import { PAGE_DIRS } from "./pages";
import { emitStaticRawSnapshots, serveWikiRawPage } from "./raw-viewer";
import {
  computeReaderVirtualCacheKey,
  type PrewarmedReaderPayload,
  readPrewarmedReaderCache,
  VITEST_READER_CACHE_VERSION,
  writePrewarmedReaderCache,
} from "./vitest-reader-cache";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));

/** dev 下 wiki 文件变了：页面收到后就地刷新快照，刷不到才整页重载（WikiPage 里监听同名事件） */
const WIKI_CHANGED = "wiki:changed";
const moduleId = "virtual:wiki-reader-snapshot";
const resolvedId = `\0${moduleId}`;
const routesModuleId = "virtual:wiki-reader-routes";
const resolvedRoutesId = `\0${routesModuleId}`;
const homeMetaModuleId = "virtual:wiki-home-directory-meta";
const resolvedHomeMetaId = `\0${homeMetaModuleId}`;
const constellationModuleId = "virtual:wiki-constellation-layout";
const resolvedConstellationId = `\0${constellationModuleId}`;
const pagePrefix = "virtual:wiki-reader-page/";
const diagramPrefix = "virtual:wiki-reader-diagram/";
const indexPrefix = "virtual:wiki-reader-index/";
const tier0Prefix = "virtual:wiki-reader-search-tier0/";
const shardPrefix = "virtual:wiki-reader-search-shard/";
const graphPrefix = "virtual:wiki-reader-graph/";
const evidencePrefix = "virtual:wiki-reader-evidence/";

const DEFAULT_FALLBACK_EVIDENCE_ID = "kv-cache-memory-profiling";
const TRUSTED_SVG_IMPORT_SPEC = "/src/content/wiki/trusted-svg.ts";

/** Interactive 2D diagram IDs whose raw SVG SHA-256 is verified against approved hashes at runtime. */
const REGISTERED_INTERACTIVE_DIAGRAM_IDS = new Set([
  "acl-graph-fig-mode-budget",
  "chunked-prefill-fig-budget-game",
  "context-parallel-fig-interleave-slots",
  "mem-prof-fig-qwen3-waterfall",
  "moe-router-calc-qwen3",
  "roofline-matmul-intensity",
  "speculative-decoding",
  "token-bpe",
]);

const INTERNAL_SVG_REF_RE = /^url\(#[A-Za-z0-9_-]+\)$/;
const POST_V030_SUMMARY_RE = /^(?:main\s*分支新增|v0\.3[2-9](?:\.\d+)?(?:rc)?\s*(?:起|与\s*main\s*新增))/i;
const JSON_PROP_KEY_RE = /["']([a-zA-Z_][a-zA-Z0-9_.]*)["']\s*:/g;

function isCatalogEntryPostV030(entry: UnifiedAscendParamEntry): boolean {
  return (
    entry.statusByVersion["v0.30.0"] !== "supported" &&
    (entry.statusByVersion["v0.32.0rc"] === "supported" ||
      entry.statusByVersion["v0.34.0"] === "supported" ||
      entry.statusByVersion.main === "supported")
  );
}

interface BuildServeFenceStamperTools {
  readonly parseVllmServeCommand: typeof ParseVllmServeCommandFn;
  readonly buildHardwareDeployHrefFromCommand: typeof BuildHardwareDeployHrefFn;
  readonly getUnifiedParamByWikiParamId: (id: string) => UnifiedAscendParamEntry | null;
  readonly getUnifiedParamByAdditionalConfigPath: (path: string) => UnifiedAscendParamEntry | null;
  readonly postV030AdditionalSubkeys: ReadonlySet<string>;
}

let cachedServeStamperToolsPromise: Promise<BuildServeFenceStamperTools> | undefined;

function loadBuildServeFenceStamperTools(): Promise<BuildServeFenceStamperTools> {
  if (!cachedServeStamperToolsPromise) {
    cachedServeStamperToolsPromise = Promise.all([
      import("../../src/sim/doctor/cliParser"),
      import("../../src/app/model/hardwareDeployOverlay"),
      import("../../src/sim/catalog/unifiedAscendCatalog"),
    ]).then(([cliMod, hwMod, catalogMod]) => {
      const supportedV030 = new Set<string>();
      const postV030 = new Set<string>();
      for (const entry of catalogMod.UNIFIED_ASCEND_CATALOG) {
        if (entry.origin !== "additional_config" || !entry.additionalConfigPath) continue;
        const leaf = entry.additionalConfigPath.split(".").at(-1);
        if (!leaf) continue;
        if (entry.statusByVersion["v0.30.0"] === "supported") supportedV030.add(leaf);
        else if (isCatalogEntryPostV030(entry)) postV030.add(leaf);
      }
      const postV030AdditionalSubkeys = new Set<string>();
      for (const leaf of postV030) {
        if (!supportedV030.has(leaf)) postV030AdditionalSubkeys.add(leaf);
      }
      return {
        parseVllmServeCommand: cliMod.parseVllmServeCommand,
        buildHardwareDeployHrefFromCommand: hwMod.buildHardwareDeployHrefFromCommand,
        getUnifiedParamByWikiParamId: catalogMod.getUnifiedParamByWikiParamId,
        getUnifiedParamByAdditionalConfigPath: catalogMod.getUnifiedParamByAdditionalConfigPath,
        postV030AdditionalSubkeys,
      };
    });
  }
  return cachedServeStamperToolsPromise;
}

function hasBuildPostV030Subkey(commandText: string, tools: BuildServeFenceStamperTools): boolean {
  JSON_PROP_KEY_RE.lastIndex = 0;
  let match = JSON_PROP_KEY_RE.exec(commandText);
  while (match !== null) {
    const key = match[1]!;
    const exact = tools.getUnifiedParamByAdditionalConfigPath(key);
    if (exact) {
      if (isCatalogEntryPostV030(exact)) return true;
    } else if (tools.postV030AdditionalSubkeys.has(key)) {
      return true;
    }
    match = JSON_PROP_KEY_RE.exec(commandText);
  }
  return false;
}

function isBuildPostV030Page(page: RegistryEntry, tools: BuildServeFenceStamperTools): boolean {
  const entry = tools.getUnifiedParamByWikiParamId(page.id);
  if (entry) return isCatalogEntryPostV030(entry);
  if (page.verified.includes("main") && !page.verified.includes("releases/v0.30.0")) return true;
  if (page.type === "param" && page.summary && POST_V030_SUMMARY_RE.test(page.summary.trim())) return true;
  return false;
}

function inferBuildFenceRuleVersion(
  commandText: string,
  page: RegistryEntry,
  parsed: ReturnType<typeof ParseVllmServeCommandFn>,
  tools: BuildServeFenceStamperTools,
): Extract<RuleVersion, "v0.30.0" | "main"> {
  if (isBuildPostV030Page(page, tools) || hasBuildPostV030Subkey(commandText, tools)) {
    return "main";
  }
  if (
    (parsed.couplingInput.mainOnlyAdditionalConfigKeys?.length ?? 0) > 0 ||
    parsed.couplingInput.enableFusedMc2 === 3
  ) {
    return "main";
  }
  return "v0.30.0";
}

export interface WikiReaderPluginOptions {
  /** Opt-in content-hashed prewarmed cache for Vitest single-run unit tests on the repo root only. */
  readonly vitestPrewarmCache?: boolean;
}

export interface BuiltReaderVirtualArtifacts {
  readonly revision: string;
  readonly snapshotModuleCode: string;
  readonly routesModuleCode: string;
  readonly homeDirectoryMetaCode: string;
  readonly constellationLayoutCode: string;
  readonly pages: Map<string, string>;
  readonly diagrams: Map<string, string>;
  readonly searchIndex: string;
  readonly searchIndexJson: string;
  readonly tier0Module: string;
  readonly tier0Json: string;
  readonly shardModules: Map<string, string>;
  readonly shardJsons: Map<string, string>;
  readonly graph: string;
  readonly graphJson: string;
  readonly lockedEvidence: LockedEvidenceSnapshot;
  readonly publishedRawPaths: Set<string>;
}

export interface BuildSanitizedSvgResult {
  readonly trustedSvg: string;
  readonly hasScopedIds: boolean;
  readonly sourceHash: string;
}

function escapeXmlText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeXmlAttr(value: string): string {
  return escapeXmlText(value).replace(/"/g, "&quot;");
}

/**
 * Pure Node XML/SVG sanitizer enforcing the exact same tag/attribute whitelist as client `sanitizeDiagram`
 * (`src/content/wiki/diagram-sanitize.ts`), preserving exact `<text>`/`<tspan>` whitespace verbatim,
 * and replacing scoped `id` / `url(#id)` references with `TRUSTED_SVG_SCOPE_PLACEHOLDER`.
 * Returns `null` on any malformed XML or placeholder collision so callers fall back to runtime `sanitizeDiagram`.
 */
export function sanitizeSvgForBuild(rawSvg: string): BuildSanitizedSvgResult | null {
  if (!rawSvg || rawSvg.includes(TRUSTED_SVG_SCOPE_PLACEHOLDER)) return null;
  const src = rawSvg.startsWith("\uFEFF") ? rawSvg.slice(1) : rawSvg;
  const len = src.length;
  let pos = 0;

  interface XmlNode {
    readonly tag: string;
    readonly keep: boolean;
    readonly attrs: Array<{ readonly name: string; readonly value: string }>;
    readonly children: Array<XmlNode | string>;
  }

  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  let hasScopedIds = false;

  while (pos < len) {
    const lt = src.indexOf("<", pos);
    if (lt < 0) {
      const tail = src.slice(pos);
      if (stack.length === 0) {
        if (tail.trim().length > 0) return null;
      } else if (stack[stack.length - 1]!.keep) {
        stack[stack.length - 1]!.children.push(decodeXmlEntities(tail));
      }
      break;
    }
    if (lt > pos) {
      const rawText = src.slice(pos, lt);
      if (stack.length === 0) {
        if (rawText.trim().length > 0) return null;
      } else if (stack[stack.length - 1]!.keep) {
        stack[stack.length - 1]!.children.push(decodeXmlEntities(rawText));
      }
      pos = lt;
    }

    if (src.startsWith("<!--", pos)) {
      const end = src.indexOf("-->", pos + 4);
      if (end < 0) return null;
      pos = end + 3;
      continue;
    }
    if (src.startsWith("<?", pos)) {
      const end = src.indexOf("?>", pos + 2);
      if (end < 0) return null;
      pos = end + 2;
      continue;
    }
    if (src.startsWith("<![CDATA[", pos)) {
      const end = src.indexOf("]]>", pos + 9);
      if (end < 0 || stack.length === 0) return null;
      const top = stack[stack.length - 1]!;
      if (top.keep) top.children.push(src.slice(pos + 9, end));
      pos = end + 3;
      continue;
    }
    if (src.startsWith("<!DOCTYPE", pos) || src.startsWith("<!doctype", pos)) {
      if (stack.length > 0) return null;
      let i = pos + 9;
      let bracketDepth = 0;
      let quote: string | null = null;
      while (i < len) {
        const ch = src[i]!;
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === "[") {
          bracketDepth++;
        } else if (ch === "]") {
          if (bracketDepth > 0) bracketDepth--;
        } else if (ch === ">" && bracketDepth === 0) {
          break;
        }
        i++;
      }
      if (i >= len) return null;
      pos = i + 1;
      continue;
    }
    if (src.startsWith("</", pos)) {
      let i = pos + 2;
      const nameStart = i;
      while (i < len && /[A-Za-z0-9._:-]/.test(src[i]!)) i++;
      const closeTag = src.slice(nameStart, i);
      while (i < len && /\s/.test(src[i]!)) i++;
      if (!closeTag || src[i] !== ">" || stack.length === 0) return null;
      const popped = stack.pop()!;
      if (popped.tag !== closeTag) return null;
      pos = i + 1;
      continue;
    }

    // Opening or self-closing tag
    let i = pos + 1;
    const tagStart = i;
    while (i < len && /[A-Za-z0-9._:-]/.test(src[i]!)) i++;
    const tag = src.slice(tagStart, i);
    if (!tag) return null;

    const parent = stack[stack.length - 1];
    if (!parent && root !== null) return null;
    if (!parent && tag !== "svg") return null;
    const keep = (parent ? parent.keep : true) && ALLOWED_TAGS.has(tag);

    const attrs: Array<{ name: string; value: string }> = [];
    const seenAttrNames = new Set<string>();
    let selfClosing = false;

    while (i < len) {
      while (i < len && /\s/.test(src[i]!)) i++;
      if (i >= len) return null;
      if (src[i] === ">") {
        i++;
        break;
      }
      if (src[i] === "/" && src[i + 1] === ">") {
        selfClosing = true;
        i += 2;
        break;
      }
      const attrStart = i;
      while (i < len && /[A-Za-z0-9._:-]/.test(src[i]!)) i++;
      const attrName = src.slice(attrStart, i);
      if (!attrName || seenAttrNames.has(attrName)) return null;
      seenAttrNames.add(attrName);
      while (i < len && /\s/.test(src[i]!)) i++;
      if (src[i] !== "=") return null;
      i++;
      while (i < len && /\s/.test(src[i]!)) i++;
      const quote = src[i];
      if (quote !== '"' && quote !== "'") return null;
      i++;
      const valStart = i;
      const valEnd = src.indexOf(quote, valStart);
      if (valEnd < 0) return null;
      const rawAttrVal = src.slice(valStart, valEnd);
      i = valEnd + 1;

      if (keep) {
        const normalizedVal = decodeXmlEntities(rawAttrVal.replace(/\r\n|[\r\n\t]/g, " "));
        if (allowedAttribute(attrName, normalizedVal, tag)) {
          let finalVal = normalizedVal;
          if (attrName === "id") {
            finalVal = `${TRUSTED_SVG_SCOPE_PLACEHOLDER}${normalizedVal}`;
            hasScopedIds = true;
          } else if (INTERNAL_SVG_REF_RE.test(normalizedVal)) {
            finalVal = `url(#${TRUSTED_SVG_SCOPE_PLACEHOLDER}${normalizedVal.slice(5, -1)})`;
            hasScopedIds = true;
          }
          attrs.push({ name: attrName, value: finalVal });
        }
      }
    }

    const node: XmlNode = { tag, keep, attrs, children: [] };
    if (!parent) {
      root = node;
    } else if (keep) {
      parent.children.push(node);
    }
    if (!selfClosing) {
      stack.push(node);
    }
    pos = i;
  }

  if (stack.length !== 0 || !root || root.tag !== "svg") return null;
  if (!root.attrs.some((a) => a.name === "xmlns")) {
    root.attrs.push({ name: "xmlns", value: "http://www.w3.org/2000/svg" });
  }

  const serialize = (node: XmlNode): string => {
    let out = `<${node.tag}`;
    for (const attr of node.attrs) {
      out += ` ${attr.name}="${escapeXmlAttr(attr.value)}"`;
    }
    if (node.children.length === 0) return `${out}/>`;
    out += ">";
    for (const child of node.children) {
      out += typeof child === "string" ? escapeXmlText(child) : serialize(child);
    }
    return `${out}</${node.tag}>`;
  };

  const sourceHash = createHash("sha256").update(rawSvg).digest("hex").slice(0, 16);
  return { trustedSvg: serialize(root), hasScopedIds, sourceHash };
}

function hastTextOfNode(node: CompiledNode | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(hastTextOfNode).join("");
}

function stampServeFencesInCompiledHast(
  root: CompiledNode,
  page: RegistryEntry,
  tools: BuildServeFenceStamperTools,
): CompiledNode {
  const visit = (node: CompiledNode): CompiledNode => {
    if (node.type === "element" && node.tagName === "pre") {
      const codeNode = node.children?.find(
        (child): child is CompiledNode => child.type === "element" && child.tagName === "code",
      );
      const rawClasses = Array.isArray(codeNode?.properties?.className) ? codeNode.properties.className : [];
      const langCls = rawClasses.find((c): c is string => typeof c === "string" && c.startsWith("language-"));
      const fenceLang = langCls ? langCls.slice("language-".length).toLowerCase() : null;
      if (
        fenceLang === "wiki-scene" ||
        fenceLang === "wiki-diagram" ||
        fenceLang === "wiki-tool" ||
        fenceLang === "calc"
      ) {
        return node;
      }
      const rawText = (codeNode ? hastTextOfNode(codeNode) : hastTextOfNode(node)).replace(/\n$/, "");
      if ((!fenceLang || fenceLang === "text") && rawText && textFenceAsCalc(rawText)) {
        return node;
      }
      const mayContainVllmServe =
        Boolean(rawText) &&
        rawText.includes("vllm") &&
        rawText.includes("serve") &&
        (!fenceLang || SHELL_FENCE_LANGUAGES.has(fenceLang));
      if (!mayContainVllmServe) return node;

      const nextProps: Record<string, unknown> = {
        ...(node.properties ?? {}),
        "data-serve-fence-compiled": "1",
      };
      const candidate = extractSingleVllmServeCandidate(rawText, fenceLang);
      if (candidate) {
        const parsed = tools.parseVllmServeCommand(candidate);
        if (
          !parsed.parseDiagnostics.some((d) => d.severity === "error") &&
          isValidSingleServeModelName(parsed.model)
        ) {
          const hardwareFamily = inferFenceHardwareFamily(candidate);
          const version = inferBuildFenceRuleVersion(candidate, page, parsed, tools);
          const preserveParams =
            page.id && /^[a-z0-9][a-z0-9-_]{0,127}$/i.test(page.id)
              ? new URLSearchParams({ fromPage: page.id })
              : undefined;
          const hardwareHref = tools.buildHardwareDeployHrefFromCommand(candidate, {
            hardwareFamily,
            version,
            ...(preserveParams ? { preserveParams } : {}),
          });
          nextProps["data-approved-serve-cmd"] = candidate;
          nextProps["data-approved-serve-hw"] = hardwareFamily;
          nextProps["data-approved-serve-ver"] = version;
          if (hardwareHref) {
            nextProps["data-approved-deploy-href"] = hardwareHref;
          }
        }
      }
      return { ...node, properties: nextProps };
    }

    if (!node.children || node.children.length === 0) return node;
    let changed = false;
    const nextChildren = node.children.map((child) => {
      const updated = visit(child);
      if (updated !== child) changed = true;
      return updated;
    });
    return changed ? { ...node, children: nextChildren } : node;
  };

  return visit(root);
}

function sortSnapshotPages(snapshot: Awaited<ReturnType<typeof readReaderSnapshot>>): RegistryEntry[] {
  const texts = new Map(snapshot.pageTexts.map((p) => [p.file, p]));
  const normalized = snapshot.registry.pages.map((p) => {
    if (p.displayTitle) return p;
    const raw = texts.get(p.file)?.text;
    if (!raw) return p;
    const derived = deriveParamDisplayTitle(p, raw);
    return derived !== p.title ? { ...p, displayTitle: derived } : p;
  });
  return [...normalized].sort((a, b) => pageDisplayTitle(a).localeCompare(pageDisplayTitle(b), "en"));
}

function buildHomeDirectoryMetaSource(snapshot: Awaited<ReturnType<typeof readReaderSnapshot>>): string {
  const sorted = sortSnapshotPages(snapshot);
  const compactPages = sorted.map((p) => ({
    id: p.id,
    title: p.title,
    ...(p.shortTitle ? { shortTitle: p.shortTitle } : {}),
    ...(p.displayTitle ? { displayTitle: p.displayTitle } : {}),
    type: p.type,
    origin: p.origin,
    evidence: p.evidence,
    order: p.order,
    ...(p.toc ? { toc: p.toc } : {}),
    ...(p.legacyIds && p.legacyIds.length > 0 ? { legacyIds: p.legacyIds } : {}),
  }));
  const skippedIds = snapshot.skipped.map((p) => p.id);
  return [
    `export const revision = ${JSON.stringify(snapshot.revision)};`,
    `export const pages = JSON.parse(${JSON.stringify(JSON.stringify(compactPages))});`,
    `export const skippedIds = ${JSON.stringify(skippedIds)};`,
  ].join("\n");
}

function buildConstellationLayoutSource(snapshot: Awaited<ReturnType<typeof readReaderSnapshot>>): string {
  const sorted = sortSnapshotPages(snapshot);
  const skippedSet = new Set(snapshot.skipped.map((p) => p.id));
  const canonicalByRouteId = new Map<string, string>();
  for (const page of sorted) {
    if (skippedSet.has(page.id)) continue;
    canonicalByRouteId.set(page.id, page.id);
  }
  for (const page of sorted) {
    for (const legacyId of page.legacyIds ?? []) {
      if (!legacyId || skippedSet.has(legacyId) || canonicalByRouteId.has(legacyId)) continue;
      canonicalByRouteId.set(legacyId, page.id);
    }
  }
  // Match the exact registry order used by `graphPayload` (`extractReaderGraph(revision, snapshot.registry.pages)`)
  // so `computeConstellationInputHash()` produces an identical hash to runtime `WikiCausalGraphView`.
  const rawGraph = extractReaderGraph(snapshot.revision, snapshot.registry.pages);
  const seen = new Set<string>();
  const normalizedEdges: WikiGraphEdge[] = [];
  for (const edge of rawGraph.edges) {
    const from = canonicalByRouteId.get(edge.from);
    const to = canonicalByRouteId.get(edge.to);
    if (!from || !to || from === to) continue;
    const key = `${from}\0${to}\0${edge.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    normalizedEdges.push({ from, to, kind: edge.kind, note: edge.note });
  }
  const toc = buildToc(sorted);
  const layout = buildConstellationLayout(sorted, toc, normalizedEdges, DEFAULT_PARAM_HUB_IDS, {
    bypassPrecomputed: true,
  });
  const pageIds = layout.nodes.map((n) => n.id);
  const sectorIds = layout.nodes.map((n) => n.sectorId);
  const dedupEdgeKeys = layout.edges.map((e) => e.key);
  const coords: number[] = [];
  for (const node of layout.nodes) {
    coords.push(node.x, node.y);
  }
  const payload = {
    revision: snapshot.revision,
    solverVersion: CONSTELLATION_SOLVER_VERSION,
    pageIds,
    coords,
    edgeCount: layout.edges.length,
    inputHash: computeConstellationInputHash(pageIds, sectorIds, dedupEdgeKeys, DEFAULT_PARAM_HUB_IDS),
  };
  return `export default JSON.parse(${JSON.stringify(JSON.stringify(payload))});`;
}

function buildRoutesModuleSource(snapshot: Awaited<ReturnType<typeof readReaderSnapshot>>): string {
  const skippedSet = new Set(snapshot.skipped.map((p) => p.id));
  const canonicalByRouteId: Record<string, string> = {};
  const pagesWithSources: string[] = [];
  for (const page of snapshot.registry.pages) {
    canonicalByRouteId[page.id] = page.id;
    for (const legacyId of page.legacyIds ?? []) {
      if (!skippedSet.has(legacyId)) {
        canonicalByRouteId[legacyId] = page.id;
      }
    }
    if (page.sources.length > 0) {
      pagesWithSources.push(page.id);
    }
  }
  const defaultEvidencePageId = pagesWithSources.includes(DEFAULT_FALLBACK_EVIDENCE_ID)
    ? DEFAULT_FALLBACK_EVIDENCE_ID
    : (pagesWithSources[0] ?? null);
  return [
    `export const revision = ${JSON.stringify(snapshot.revision)};`,
    `export const initialMode = "build";`,
    `export const canonicalByRouteId = ${JSON.stringify(canonicalByRouteId)};`,
    `export const pagesWithSources = ${JSON.stringify(pagesWithSources)};`,
    `export const defaultEvidencePageId = ${JSON.stringify(defaultEvidencePageId)};`,
  ].join("\n");
}

export async function buildReaderVirtualArtifacts(
  root: string,
  opts: { readonly isBuild: boolean; readonly snapshotOpts?: SnapshotReadOptions },
): Promise<BuiltReaderVirtualArtifacts> {
  const { isBuild, snapshotOpts } = opts;
  const [{ reader: snapshot, locked }, serveStamperTools] = await Promise.all([
    readReaderSnapshotWithEvidenceLock(root, snapshotOpts),
    loadBuildServeFenceStamperTools(),
  ]);
  // 同一份无锁一致性快照共享 pageTexts；分片异步计算并预热证据白名单缓存。
  const publishedRawPaths = await publishedRawPathsAsync(root, locked);
  const trustedSvgImportSpec = (
    process.platform === "win32"
      ? resolve(root).toLowerCase() === REPO_ROOT.toLowerCase()
      : resolve(root) === REPO_ROOT
  )
    ? TRUSTED_SVG_IMPORT_SPEC
    : resolve(REPO_ROOT, "src/content/wiki/trusted-svg.ts").replace(/\\/g, "/");
  const texts = new Map(snapshot.pageTexts.map((page) => [page.file, page]));
  const diagramById = new Map(snapshot.diagrams.map((d) => [d.id, d.svg]));
  const pageRefsMap = new Map<string, string[]>();
  const diagramRefCount = new Map<string, number>();
  for (const page of snapshot.registry.pages) {
    const { text } = texts.get(page.file)!;
    const uniqueRefs = [...new Set(diagramRefs(text))].filter((ref) => diagramById.has(ref));
    pageRefsMap.set(page.id, uniqueRefs);
    for (const ref of uniqueRefs) {
      diagramRefCount.set(ref, (diagramRefCount.get(ref) ?? 0) + 1);
    }
  }
  // Build-time pre-sanitization for all non-interactive SVGs (keeps 8 interactive diagrams raw for SHA-256 verification).
  // Gated to production builds (`isBuild`) so dev/fixture virtual diagram modules keep raw source passthrough.
  const sanitizedDiagrams = new Map<string, BuildSanitizedSvgResult>();
  if (isBuild) {
    for (const [diagId, rawSvg] of diagramById) {
      if (REGISTERED_INTERACTIVE_DIAGRAM_IDS.has(diagId)) continue;
      const sanitized = sanitizeSvgForBuild(rawSvg);
      if (sanitized) sanitizedDiagrams.set(diagId, sanitized);
    }
  }
  // Deduplicate any SVG referenced by >= 2 pages into its own shared virtual module (zero duplicate chunk bytes).
  const sharedDiagramModules = new Map<string, string>();
  for (const [diagId, count] of diagramRefCount) {
    if (count >= 2) {
      const sanitized = sanitizedDiagrams.get(diagId);
      if (sanitized) {
        sharedDiagramModules.set(
          diagId,
          `import { registerBuildTrustedSvg as _t } from ${JSON.stringify(trustedSvgImportSpec)};\nexport default _t(${JSON.stringify(sanitized.trustedSvg)},${sanitized.hasScopedIds ? "true" : "false"},${JSON.stringify(sanitized.sourceHash)});`,
        );
      } else {
        sharedDiagramModules.set(diagId, `export default ${JSON.stringify(diagramById.get(diagId)!)};`);
      }
    }
  }
  const modules = new Map<string, string>();
  const loaders = snapshot.registry.pages.map((page) => {
    const { text, compiled } = texts.get(page.file)!;
    const stampedCompiled = compiled
      ? stampServeFencesInCompiledHast(compiled, page, serveStamperTools)
      : undefined;
    const refs = pageRefsMap.get(page.id) ?? [];
    const sharedRefs = refs.filter((ref) => sharedDiagramModules.has(ref));
    let hasInlineTrusted = false;
    const inlineDiagrams = refs
      .filter((ref) => !sharedDiagramModules.has(ref))
      .map((ref) => {
        const sanitized = sanitizedDiagrams.get(ref);
        if (sanitized) {
          hasInlineTrusted = true;
          return {
            id: ref,
            svg: sanitized.trustedSvg,
            _ts: sanitized.hasScopedIds ? 1 : 0,
            _th: sanitized.sourceHash,
          };
        }
        return { id: ref, svg: diagramById.get(ref)! };
      });
    // Keep compiled Markdown as data so Vite does not transform its entire tree as JavaScript.
    const payload = JSON.stringify({
      revision: snapshot.revision,
      file: page.file,
      ...(isBuild && stampedCompiled ? {} : { text }),
      ...(stampedCompiled ? { packedCompiled: packCompiledNode(stampedCompiled) } : {}),
      ...(page.legacyAnchors ? { legacyAnchors: page.legacyAnchors } : {}),
      sources: page.sources,
      ...(page.rawSources ? { rawSources: page.rawSources } : {}),
      relations: page.relations,
      backlinks: page.backlinks,
      diagrams: inlineDiagrams,
    });
    const trustImport = hasInlineTrusted
      ? `import { registerBuildTrustedSvg as _t } from ${JSON.stringify(trustedSvgImportSpec)};\n`
      : "";
    const trustStampStmt = hasInlineTrusted
      ? `for(const _d of _p.diagrams){if(_d._th){_t(_d.svg,!!_d._ts,_d._th);delete _d._ts;delete _d._th;}}`
      : "";
    if (sharedRefs.length > 0) {
      const imports = sharedRefs
        .map(
          (ref, idx) =>
            `import _d${idx} from ${JSON.stringify(`${diagramPrefix}${snapshot.revision}/${ref}`)};`,
        )
        .join("\n");
      const sharedEntries = sharedRefs
        .map((ref, idx) => `{id:${JSON.stringify(ref)},svg:_d${idx}}`)
        .join(",");
      modules.set(
        page.id,
        `${trustImport}${imports}\nconst _p=JSON.parse(${JSON.stringify(payload)});${trustStampStmt}_p.diagrams=[..._p.diagrams,${sharedEntries}];export default _p;`,
      );
    } else if (hasInlineTrusted) {
      modules.set(
        page.id,
        `${trustImport}const _p=JSON.parse(${JSON.stringify(payload)});${trustStampStmt}export default _p;`,
      );
    } else {
      modules.set(page.id, `export default JSON.parse(${JSON.stringify(payload)});`);
    }
    return `${JSON.stringify(page.id)}:()=>import(${JSON.stringify(`${pagePrefix}${snapshot.revision}/${page.id}`)}).then(m=>m.default)`;
  });
  const lightRegistry = {
    ...snapshot.registry,
    pages: snapshot.registry.pages.map(
      ({
        sources,
        rawSources: _rawSources,
        relations: _relations,
        backlinks: _backlinks,
        legacyAnchors: _legacyAnchors,
        ...light
      }) => ({
        ...light,
        ...(sources.length > 0 ? { hasSources: true } : {}),
      }),
    ),
  };
  const routesModuleCode = buildRoutesModuleSource(snapshot);
  const homeDirectoryMetaCode = buildHomeDirectoryMetaSource(snapshot);
  const constellationLayoutCode = buildConstellationLayoutSource(snapshot);
  const pageTypesById = new Map<string, PageType>(snapshot.registry.pages.map((p) => [p.id, p.type]));
  const tiered = encodeTieredSearchIndex(snapshot.searchIndex, snapshot.revision, pageTypesById);
  const tier0Json = JSON.stringify(tiered.tier0);
  const shardJsons = new Map<string, string>();
  const shardModules = new Map<string, string>();
  for (const [hex, payload] of Object.entries(tiered.shards)) {
    const json = JSON.stringify(payload);
    shardJsons.set(hex, json);
    shardModules.set(hex, `export default ${json};`);
  }
  const indexPayload = JSON.stringify(snapshot.searchIndex);
  const graphPayload = JSON.stringify(extractReaderGraph(snapshot.revision, snapshot.registry.pages));
  const buildRevLiteral = JSON.stringify(snapshot.revision);
  const fetchJsonWithFallbackHelper = `const _isOff=(r,isApi)=>{const ct=(r.headers.get("content-type")||"").toLowerCase();return r.headers.get("x-wiki-backend-offline")==="1"||r.status===404||r.status===502||r.status===503||r.status===504||(r.ok&&ct.includes("text/html"))||(!isApi&&!r.ok);};const _fetchChain=async(urls,msg)=>{let err;for(let i=0;i<urls.length;i++){const last=i===urls.length-1;const isApi=urls[i].startsWith("/api/");let r;try{r=await fetch(urls[i]);}catch(e){err=e;if(!last)continue;break;}if(_isOff(r,isApi)){err=new Error(msg);if(!last)continue;break;}if(!r.ok){const b=await r.json().catch(()=>null);const e=new Error((b&&typeof b.error==="string"&&b.error)||msg);e.status=r.status;throw e;}try{return await r.json();}catch(e){err=e;if(!last)continue;break;}}throw err instanceof Error?err:new Error(msg);};`;
  const fetchLivePageExpr = `(id,rev)=>fetch("/api/wiki/pages/"+encodeURIComponent(id)+"?revision="+encodeURIComponent(rev)).then(async r=>{if(_isOff(r,true)){const e=new Error("页面加载失败，请检查连接后重试。");e._offline=true;throw e;}if(!r.ok){const b=await r.json().catch(()=>null);const e=new Error((b&&typeof b.error==="string"&&b.error)||"页面加载失败，请检查连接后重试。");e.status=r.status;throw e;}return r.json().catch(()=>{const e=new Error("页面加载失败，请检查连接后重试。");e._offline=true;throw e;});},()=>{const e=new Error("页面加载失败，请检查连接后重试。");e._offline=true;throw e;})`;
  const loadPageExpr = `(id,rev)=>(!rev||rev===${buildRevLiteral})&&pages[id]?pages[id]():(${fetchLivePageExpr})(id,rev??${buildRevLiteral}).catch(err=>{if(err&&err._offline&&pages[id])return pages[id]();throw err;})`;
  const fetchIndexExpr = isBuild
    ? `(rev)=>{const r=rev??${buildRevLiteral};if(r===${buildRevLiteral})return Promise.reject(new Error("静态构建使用分层索引，无单体全量索引文件。"));return _fetchChain(["/api/wiki/pages?view=search-index&revision="+encodeURIComponent(r)],"检索索引加载失败，请检查连接后重试。");}`
    : `(rev)=>fetch((!rev||rev===${buildRevLiteral})?${JSON.stringify(`./wiki-search/index-${snapshot.revision}.json`)}:"/api/wiki/pages?view=search-index&revision="+encodeURIComponent(rev)).then(r=>{if(!r.ok)throw new Error("检索索引加载失败，请检查连接后重试。");return r.json();},()=>{throw new Error("检索索引加载失败，请检查连接后重试。");})`;
  const loadIndexExpr = isBuild
    ? fetchIndexExpr
    : `(rev)=>typeof window==="undefined"&&(!rev||rev===${buildRevLiteral})?import(${JSON.stringify(`${indexPrefix}${snapshot.revision}`)}).then(m=>m.default):(${fetchIndexExpr})(rev)`;
  const fetchTier0Expr = `(rev)=>{const r=rev??${buildRevLiteral};const built=${JSON.stringify(`./wiki-search/tier0-${snapshot.revision}.json`)};const st="./wiki-search/tier0-"+r+".json";return r===${buildRevLiteral}?_fetchChain([built],"检索索引加载失败，请检查连接后重试。"):_fetchChain(["/api/wiki/pages?view=search-tier0&revision="+encodeURIComponent(r),st,built],"检索索引加载失败，请检查连接后重试。");}`;
  const loadTier0Expr = isBuild
    ? fetchTier0Expr
    : `(rev)=>typeof window==="undefined"&&(!rev||rev===${buildRevLiteral})?import(${JSON.stringify(`${tier0Prefix}${snapshot.revision}`)}).then(m=>m.default):(${fetchTier0Expr})(rev)`;
  const fetchShardExpr = `(hex,rev)=>{const r=rev??${buildRevLiteral};const built="./wiki-search/shard-"+hex+"-"+${buildRevLiteral}+".json";const st="./wiki-search/shard-"+hex+"-"+r+".json";return r===${buildRevLiteral}?_fetchChain([built],"检索索引分片加载失败，请检查连接后重试。"):_fetchChain(["/api/wiki/pages?view=search-shard&bucket="+encodeURIComponent(hex)+"&revision="+encodeURIComponent(r),st,built],"检索索引分片加载失败，请检查连接后重试。");}`;
  const fetchGraphExpr = `(rev)=>{const r=rev??${buildRevLiteral};const built=${JSON.stringify(`./wiki-graph/graph-${snapshot.revision}.json`)};return r===${buildRevLiteral}?_fetchChain([built],"知识图谱加载失败，请检查连接后重试。"):_fetchChain(["/api/wiki/pages?view=graph&revision="+encodeURIComponent(r),built],"知识图谱加载失败，请检查连接后重试。");}`;
  const loadGraphExpr = isBuild
    ? fetchGraphExpr
    : `(rev)=>typeof window==="undefined"&&(!rev||rev===${buildRevLiteral})?import(${JSON.stringify(`${graphPrefix}${snapshot.revision}`)}).then(m=>m.default):(${fetchGraphExpr})(rev)`;
  const fetchEvidenceExpr = `(id,rev)=>{const r=rev??${buildRevLiteral};const built="./wiki-evidence/"+${buildRevLiteral}+"/"+encodeURIComponent(id)+".json";return r===${buildRevLiteral}?_fetchChain([built],"证据资料加载失败，请检查连接后重试。"):_fetchChain(["/api/wiki/evidence?page="+encodeURIComponent(id)+"&revision="+encodeURIComponent(r),built],"证据资料加载失败，请检查连接后重试。");}`;
  const manifestJson = JSON.stringify({
    revision: snapshot.revision,
    registry: lightRegistry,
    skipped: snapshot.skipped,
  });
  let snapshotModuleCode: string;
  if (isBuild) {
    snapshotModuleCode = `export default ${manifestJson};\nexport const buildRevision=${buildRevLiteral};\n${fetchJsonWithFallbackHelper}\nconst pages={${loaders.join(",")}};export const loadPage=${loadPageExpr};export const loadSearchIndex=${loadIndexExpr};export const loadSearchTier0=${loadTier0Expr};export const loadSearchShard=${fetchShardExpr};export const loadWikiGraph=${loadGraphExpr};export const loadPageEvidence=${fetchEvidenceExpr};`;
  } else {
    const evLoaders = snapshot.registry.pages.map(
      (page) =>
        `${JSON.stringify(page.id)}:()=>import(${JSON.stringify(`${evidencePrefix}${snapshot.revision}/${page.id}`)}).then(m=>m.default)`,
    );
    const shardLoaders = Array.from({ length: SEARCH_SHARD_COUNT }, (_, b) => {
      const hex = searchShardBucketHex(b);
      return `${JSON.stringify(hex)}:()=>import(${JSON.stringify(`${shardPrefix}${snapshot.revision}/${hex}`)}).then(m=>m.default)`;
    });
    const loadShardDevExpr = `(hex,rev)=>typeof window==="undefined"&&(!rev||rev===${buildRevLiteral})&&searchShards[hex]?searchShards[hex]():(${fetchShardExpr})(hex,rev)`;
    snapshotModuleCode = `export default ${manifestJson};\nexport const buildRevision=${buildRevLiteral};\n${fetchJsonWithFallbackHelper}\nconst pages={${loaders.join(",")}};const evPages={${evLoaders.join(",")}};const searchShards={${shardLoaders.join(",")}};export const loadPage=${loadPageExpr};export const loadSearchIndex=${loadIndexExpr};export const loadSearchTier0=${loadTier0Expr};export const loadSearchShard=${loadShardDevExpr};export const loadWikiGraph=${loadGraphExpr};export const loadPageEvidence=(id,rev)=>typeof window==="undefined"&&rev===${buildRevLiteral}&&evPages[id]?evPages[id]():(${fetchEvidenceExpr})(id,rev);`;
  }
  return {
    revision: snapshot.revision,
    snapshotModuleCode,
    routesModuleCode,
    homeDirectoryMetaCode,
    constellationLayoutCode,
    pages: modules,
    diagrams: sharedDiagramModules,
    searchIndex: `export default ${indexPayload};`,
    searchIndexJson: indexPayload,
    tier0Module: `export default ${tier0Json};`,
    tier0Json,
    shardModules,
    shardJsons,
    graph: `export default ${graphPayload};`,
    graphJson: graphPayload,
    lockedEvidence: locked,
    publishedRawPaths,
  };
}

/** Embed metadata, bodies and identity from one consistent lock-free read; deduplicate shared SVGs across chunks. */
export function wikiReaderPlugin(options: WikiReaderPluginOptions = {}): Plugin {
  let root = process.cwd();
  let outDir = resolve(root, "dist");
  let isBuild = false;
  let resolvedByConfig = false;
  let isWatch = false;
  let lockedPublishedRawPaths: Set<string> | undefined;
  let lockedTieredSearch:
    | { revision: string; tier0Json: string; shardJsons: Map<string, string> }
    | undefined;
  let lockedGraph: { revision: string; json: string } | undefined;
  let lockedEvidenceSnapshot: LockedEvidenceSnapshot | undefined;
  let cachedRoutesSource: { revision: string; code: string } | undefined;
  let cachedHomeMetaSource: { revision: string; code: string } | undefined;
  let cachedConstellationSource: { revision: string; code: string } | undefined;
  type ExtendedPrewarmedPayload = PrewarmedReaderPayload & {
    readonly homeDirectoryMetaCode?: string;
    readonly constellationLayoutCode?: string;
  };
  let inflightVitestHydration: Promise<ExtendedPrewarmedPayload> | undefined;
  const revisions = new Map<
    string,
    {
      pages: Map<string, string>;
      diagrams: Map<string, string>;
      searchIndex: string;
      searchIndexJson: string;
      tier0Module: string;
      tier0Json: string;
      shardModules: Map<string, string>;
      shardJsons: Map<string, string>;
      graph: string;
      graphJson: string;
      lockedEvidence: LockedEvidenceSnapshot;
    }
  >();

  const isSameRoot = (candidate: string): boolean =>
    process.platform === "win32"
      ? resolve(candidate).toLowerCase() === REPO_ROOT.toLowerCase()
      : resolve(candidate) === REPO_ROOT;

  const canUseVitestCache = (): boolean =>
    options.vitestPrewarmCache === true &&
    resolvedByConfig &&
    !isBuild &&
    !isWatch &&
    process.env.VITEST === "true" &&
    process.env.INFRA_LAB_VITEST_WATCH !== "1" &&
    isSameRoot(root);

  const hydrateFromVitestCache = (): Promise<ExtendedPrewarmedPayload> => {
    if (!inflightVitestHydration) {
      inflightVitestHydration = (async () => {
        const cacheKey =
          process.env.INFRA_LAB_VITEST_READER_CACHE_KEY || (await computeReaderVirtualCacheKey(root));
        let payload = (await readPrewarmedReaderCache(root, cacheKey)) as
          | ExtendedPrewarmedPayload
          | undefined;
        if (
          !payload ||
          typeof payload.homeDirectoryMetaCode !== "string" ||
          typeof payload.constellationLayoutCode !== "string"
        ) {
          const built = await buildReaderVirtualArtifacts(root, {
            isBuild: false,
            snapshotOpts: { persistCache: false, bypassDiskCache: true },
          });
          payload = {
            version: VITEST_READER_CACHE_VERSION,
            cacheKey,
            root: resolve(root),
            revision: built.revision,
            snapshotModuleCode: built.snapshotModuleCode,
            routesModuleCode: built.routesModuleCode,
            homeDirectoryMetaCode: built.homeDirectoryMetaCode,
            constellationLayoutCode: built.constellationLayoutCode,
            pages: built.pages,
            diagrams: built.diagrams,
            searchIndex: built.searchIndex,
            searchIndexJson: built.searchIndexJson,
            tier0Module: built.tier0Module,
            tier0Json: built.tier0Json,
            shardModules: built.shardModules,
            shardJsons: built.shardJsons,
            graph: built.graph,
            graphJson: built.graphJson,
            lockedEvidence: built.lockedEvidence,
          };
          await writePrewarmedReaderCache(root, payload);
        }
        lockedEvidenceSnapshot = payload.lockedEvidence;
        lockedTieredSearch = {
          revision: payload.revision,
          tier0Json: payload.tier0Json,
          shardJsons: payload.shardJsons,
        };
        lockedGraph = { revision: payload.revision, json: payload.graphJson };
        cachedRoutesSource = { revision: payload.revision, code: payload.routesModuleCode };
        if (payload.homeDirectoryMetaCode) {
          cachedHomeMetaSource = { revision: payload.revision, code: payload.homeDirectoryMetaCode };
        }
        if (payload.constellationLayoutCode) {
          cachedConstellationSource = {
            revision: payload.revision,
            code: payload.constellationLayoutCode,
          };
        }
        revisions.set(payload.revision, {
          pages: payload.pages,
          diagrams: payload.diagrams,
          searchIndex: payload.searchIndex,
          searchIndexJson: payload.searchIndexJson,
          tier0Module: payload.tier0Module,
          tier0Json: payload.tier0Json,
          shardModules: payload.shardModules,
          shardJsons: payload.shardJsons,
          graph: payload.graph,
          graphJson: payload.graphJson,
          lockedEvidence: payload.lockedEvidence,
        });
        while (revisions.size > 2) revisions.delete(revisions.keys().next().value!);
        return payload;
      })().catch((error) => {
        inflightVitestHydration = undefined;
        throw error;
      });
    }
    return inflightVitestHydration;
  };

  return {
    name: "wiki-reader-snapshot",
    configResolved(config) {
      root = config.root;
      outDir = resolve(config.root, config.build.outDir);
      isBuild = config.command === "build";
      resolvedByConfig = true;
      isWatch = Boolean((config as { test?: { watch?: boolean } }).test?.watch);
    },
    resolveId(id) {
      return id === moduleId ||
        id === routesModuleId ||
        id === homeMetaModuleId ||
        id === constellationModuleId ||
        id.startsWith(pagePrefix) ||
        id.startsWith(diagramPrefix) ||
        id.startsWith(indexPrefix) ||
        id.startsWith(tier0Prefix) ||
        id.startsWith(shardPrefix) ||
        id.startsWith(graphPrefix) ||
        id.startsWith(evidencePrefix)
        ? `\0${id}`
        : undefined;
    },
    async load(id) {
      if (id === resolvedRoutesId) {
        if (canUseVitestCache()) {
          return (await hydrateFromVitestCache()).routesModuleCode;
        }
        if (isBuild && cachedRoutesSource) return cachedRoutesSource.code;
        const snapshot = await readReaderSnapshot(root);
        const code = buildRoutesModuleSource(snapshot);
        cachedRoutesSource = { revision: snapshot.revision, code };
        return code;
      }
      if (id === resolvedHomeMetaId) {
        if (canUseVitestCache()) {
          return (await hydrateFromVitestCache()).homeDirectoryMetaCode!;
        }
        if (isBuild && cachedHomeMetaSource) return cachedHomeMetaSource.code;
        const snapshot = await readReaderSnapshot(root);
        const code = buildHomeDirectoryMetaSource(snapshot);
        cachedHomeMetaSource = { revision: snapshot.revision, code };
        return code;
      }
      if (id === resolvedConstellationId) {
        if (canUseVitestCache()) {
          return (await hydrateFromVitestCache()).constellationLayoutCode!;
        }
        if (isBuild && cachedConstellationSource) return cachedConstellationSource.code;
        const snapshot = await readReaderSnapshot(root);
        const code = buildConstellationLayoutSource(snapshot);
        cachedConstellationSource = { revision: snapshot.revision, code };
        return code;
      }
      const getRevisionEntry = async (revision: string) => {
        if (!revisions.has(revision) && canUseVitestCache()) {
          await hydrateFromVitestCache();
        }
        return revisions.get(revision);
      };
      if (id.startsWith(`\0${pagePrefix}`)) {
        const [revision, page] = id.slice(pagePrefix.length + 1).split("/");
        const source = (await getRevisionEntry(revision!))?.pages.get(page!);
        if (!source) throw new Error("知识库版本已更新，请刷新页面。");
        return source;
      }
      if (id.startsWith(`\0${diagramPrefix}`)) {
        const [revision, diagramId] = id.slice(diagramPrefix.length + 1).split("/");
        const source = (await getRevisionEntry(revision!))?.diagrams.get(diagramId!);
        if (!source) throw new Error("知识库版本已更新，请刷新页面。");
        return source;
      }
      if (id.startsWith(`\0${indexPrefix}`)) {
        const revision = id.slice(indexPrefix.length + 1);
        const source = (await getRevisionEntry(revision))?.searchIndex;
        if (!source) throw new Error("知识库版本已更新，请刷新页面。");
        return source;
      }
      if (id.startsWith(`\0${tier0Prefix}`)) {
        const revision = id.slice(tier0Prefix.length + 1);
        const source = (await getRevisionEntry(revision))?.tier0Module;
        if (!source) throw new Error("知识库版本已更新，请刷新页面。");
        return source;
      }
      if (id.startsWith(`\0${shardPrefix}`)) {
        const [revision, bucketHex] = id.slice(shardPrefix.length + 1).split("/");
        const source = (await getRevisionEntry(revision!))?.shardModules.get(bucketHex!);
        if (!source) throw new Error("知识库版本已更新，请刷新页面。");
        return source;
      }
      if (id.startsWith(`\0${graphPrefix}`)) {
        const revision = id.slice(graphPrefix.length + 1);
        const source = (await getRevisionEntry(revision))?.graph;
        if (!source) throw new Error("知识库版本已更新，请刷新页面。");
        return source;
      }
      if (id.startsWith(`\0${evidencePrefix}`)) {
        const [revision, page] = id.slice(evidencePrefix.length + 1).split("/");
        const entry = await getRevisionEntry(revision!);
        if (!entry) throw new Error("知识库版本已更新，请刷新页面。");
        // 与 HTTP 中间件共用同一个进程内异步缓存服务（同键在途去重，不阻塞事件循环）。
        const pack = await getPageEvidenceCached(root, entry.lockedEvidence, page!);
        if (!pack) throw new Error("未找到对应知识库页面。");
        return `export default ${JSON.stringify(pack)};`;
      }
      if (id !== resolvedId) return;
      if (canUseVitestCache()) {
        return (await hydrateFromVitestCache()).snapshotModuleCode;
      }
      const built = await buildReaderVirtualArtifacts(root, { isBuild });
      lockedEvidenceSnapshot = built.lockedEvidence;
      lockedPublishedRawPaths = built.publishedRawPaths;
      cachedRoutesSource = { revision: built.revision, code: built.routesModuleCode };
      cachedHomeMetaSource = { revision: built.revision, code: built.homeDirectoryMetaCode };
      cachedConstellationSource = { revision: built.revision, code: built.constellationLayoutCode };
      lockedTieredSearch = {
        revision: built.revision,
        tier0Json: built.tier0Json,
        shardJsons: built.shardJsons,
      };
      lockedGraph = { revision: built.revision, json: built.graphJson };
      revisions.set(built.revision, {
        pages: built.pages,
        diagrams: built.diagrams,
        searchIndex: built.searchIndex,
        searchIndexJson: built.searchIndexJson,
        tier0Module: built.tier0Module,
        tier0Json: built.tier0Json,
        shardModules: built.shardModules,
        shardJsons: built.shardJsons,
        graph: built.graph,
        graphJson: built.graphJson,
        lockedEvidence: built.lockedEvidence,
      });
      // Retain the previous dev generation for imports already in flight.
      while (revisions.size > 2) revisions.delete(revisions.keys().next().value!);
      return built.snapshotModuleCode;
    },
    configureServer(server) {
      if (process.env.VITEST !== "true") {
        void readReaderSnapshot(root).catch((error) =>
          server.config.logger.warn(`知识库预热未完成：${String(error)}`),
        );
      }
      const wiki = join(root, "wiki");
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.startsWith("/wiki-evidence/")) {
          const pathname = new URL(req.url, "http://127.0.0.1").pathname;
          const m = /^\/wiki-evidence\/([a-f0-9]{64})\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/.exec(pathname);
          if (!m) {
            res.writeHead(404, {
              "content-type": "text/plain; charset=utf-8",
              "x-content-type-options": "nosniff",
            });
            res.end("未找到对应页面的证据资料。");
            return;
          }
          const entry = revisions.get(m[1]!);
          let json: string | undefined;
          try {
            // 允许读取仍保留的锁定旧版本；取不到该版本时落到下方 404。
            const locked = entry?.lockedEvidence ?? (await readLockedEvidenceSnapshot(root));
            if (locked.revision === m[1]) {
              const pack = await getPageEvidenceCached(root, locked, m[2]!);
              if (pack) json = JSON.stringify(pack);
            }
          } catch {
            res.writeHead(503, {
              "content-type": "text/plain; charset=utf-8",
              "x-content-type-options": "nosniff",
            });
            res.end("知识库快照或证据资料暂不可用，请稍后重试。");
            return;
          }
          if (!json) {
            res.writeHead(404, {
              "content-type": "text/plain; charset=utf-8",
              "x-content-type-options": "nosniff",
            });
            res.end("知识库版本已更新或页面不存在，请刷新页面。");
            return;
          }
          res.writeHead(200, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          });
          res.end(json);
          return;
        }
        if (req.url?.startsWith("/wiki-search/")) {
          const pathname = new URL(req.url, "http://127.0.0.1").pathname;
          const tier0Match = /^\/wiki-search\/tier0-([a-f0-9]{64})\.json$/.exec(pathname);
          const shardMatch = /^\/wiki-search\/shard-([0-3][0-9a-f])-([a-f0-9]{64})\.json$/.exec(pathname);
          const legacyMatch = /^\/wiki-search\/index-([a-f0-9]{64})\.json$/.exec(pathname);
          if (!tier0Match && !shardMatch && !legacyMatch) {
            res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
            res.end("未找到对应版本的检索索引。");
            return;
          }
          const reqRev = tier0Match?.[1] ?? shardMatch?.[2] ?? legacyMatch![1]!;
          let json: string | undefined;
          const cachedRev = revisions.get(reqRev);
          const getCachedTieredForSnapshot = (snapshot: Awaited<ReturnType<typeof readReaderSnapshot>>) => {
            if (lockedTieredSearch?.revision === snapshot.revision) {
              return lockedTieredSearch;
            }
            const pageTypes = new Map<string, PageType>(snapshot.registry.pages.map((p) => [p.id, p.type]));
            const encoded = encodeTieredSearchIndex(snapshot.searchIndex, snapshot.revision, pageTypes);
            const entry = {
              revision: snapshot.revision,
              tier0Json: JSON.stringify(encoded.tier0),
              shardJsons: new Map(Object.entries(encoded.shards).map(([k, v]) => [k, JSON.stringify(v)])),
            };
            lockedTieredSearch = entry;
            return entry;
          };
          if (tier0Match) {
            json = cachedRev?.tier0Json;
            if (!json) {
              const snapshot = await readReaderSnapshot(root);
              if (snapshot.revision === reqRev) {
                json = getCachedTieredForSnapshot(snapshot).tier0Json;
              }
            }
          } else if (shardMatch) {
            const hex = shardMatch[1]!;
            json = cachedRev?.shardJsons.get(hex);
            if (!json) {
              const snapshot = await readReaderSnapshot(root);
              if (snapshot.revision === reqRev) {
                json = getCachedTieredForSnapshot(snapshot).shardJsons.get(hex);
              }
            }
          } else if (legacyMatch) {
            json = cachedRev?.searchIndexJson;
            if (!json) {
              const snapshot = await readReaderSnapshot(root);
              if (snapshot.revision === reqRev) json = JSON.stringify(snapshot.searchIndex);
            }
          }
          if (!json) {
            res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
            res.end("知识库版本已更新，请刷新页面。");
            return;
          }
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(json);
          return;
        }
        if (req.url?.startsWith("/wiki-graph/")) {
          const pathname = new URL(req.url, "http://127.0.0.1").pathname;
          const m = /^\/wiki-graph\/(?:graph-)?([a-f0-9]{64})\.json$/.exec(pathname);
          if (!m) {
            res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
            res.end("未找到对应版本的知识图谱。");
            return;
          }
          let json = revisions.get(m[1]!)?.graphJson;
          if (!json) {
            const snapshot = await readReaderSnapshot(root);
            if (snapshot.revision === m[1]) {
              json = JSON.stringify(extractReaderGraph(snapshot.revision, snapshot.registry.pages));
            }
          }
          if (!json) {
            res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
            res.end("知识库版本已更新，请刷新页面。");
            return;
          }
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(json);
          return;
        }
        if (!req.url?.startsWith("/wiki-raw/")) return next();
        let url: URL;
        try {
          url = new URL(req.url, "http://127.0.0.1");
        } catch {
          res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
          res.end("非法请求地址。");
          return;
        }
        try {
          const snapshot = await readReaderSnapshot(root);
          const published = await publishedRawPathsAsync(root, snapshot);
          if (!serveWikiRawPage(req.method, url, res, wiki, published)) next();
        } catch {
          res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
          res.end("知识库快照暂不可用，请稍后重试。");
        }
      });
      if (process.env.VITEST === "true") return;
      const watched = [...PAGE_DIRS, "raw", DIAGRAM_DIR, SLICE_DIR];
      server.watcher.add([join(wiki, "HANDBOOK.md"), ...watched.map((dir) => join(wiki, dir))]);
      let pending: ReturnType<typeof setTimeout> | undefined;
      const changed = (_event: string, file: string) => {
        const path = relative(wiki, file).replace(/\\/g, "/");
        const inWatched = watched.some((dir) => path.startsWith(`${dir}/`));
        // 图或版本切片改了也要刷：正文没动但画面/版本矩阵变了，页面上仍应实时更新
        const relevant =
          path === "HANDBOOK.md" ||
          (inWatched &&
            (path.endsWith(".md") ||
              path.startsWith(`${DIAGRAM_DIR}/`) ||
              (path.startsWith(`${SLICE_DIR}/`) && path.endsWith(".yaml"))));
        if (!relevant) return;
        const module = server.moduleGraph.getModuleById(resolvedId);
        if (module) server.moduleGraph.invalidateModule(module);
        const routesMod = server.moduleGraph.getModuleById(resolvedRoutesId);
        if (routesMod) server.moduleGraph.invalidateModule(routesMod);
        const homeMetaMod = server.moduleGraph.getModuleById(resolvedHomeMetaId);
        if (homeMetaMod) server.moduleGraph.invalidateModule(homeMetaMod);
        const constellationMod = server.moduleGraph.getModuleById(resolvedConstellationId);
        if (constellationMod) server.moduleGraph.invalidateModule(constellationMod);
        cachedRoutesSource = undefined;
        cachedHomeMetaSource = undefined;
        cachedConstellationSource = undefined;
        // 一次发布会连着写好几个文件。逐个文件整页重载，读者会在批准途中被反复刷掉——
        // 面板状态丢了，在途的批准请求也断了。攒成一次通知，由页面自己就地换数据。
        clearTimeout(pending);
        pending = setTimeout(() => server.ws.send({ type: "custom", event: WIKI_CHANGED }), 250);
      };
      server.watcher.on("all", changed);
      server.httpServer?.once("close", () => {
        clearTimeout(pending);
        server.watcher.off("all", changed);
      });
    },
    async writeBundle(options) {
      const targetOut = options.dir ? resolve(root, options.dir) : outDir;
      const snapshot =
        lockedPublishedRawPaths && lockedTieredSearch && lockedGraph
          ? undefined
          : await readReaderSnapshot(root);
      const published = lockedPublishedRawPaths ?? (await publishedRawPathsAsync(root, snapshot!));
      const tieredEntry =
        lockedTieredSearch ??
        (() => {
          const pageTypes = new Map<string, PageType>(snapshot!.registry.pages.map((p) => [p.id, p.type]));
          const encoded = encodeTieredSearchIndex(snapshot!.searchIndex, snapshot!.revision, pageTypes);
          return {
            revision: snapshot!.revision,
            tier0Json: JSON.stringify(encoded.tier0),
            shardJsons: new Map(Object.entries(encoded.shards).map(([hex, p]) => [hex, JSON.stringify(p)])),
          };
        })();
      const graphEntry = lockedGraph ?? {
        revision: snapshot!.revision,
        json: JSON.stringify(extractReaderGraph(snapshot!.revision, snapshot!.registry.pages)),
      };
      emitStaticRawSnapshots(join(root, "wiki"), targetOut, published);
      const searchDir = join(targetOut, "wiki-search");
      mkdirSync(searchDir, { recursive: true });
      writeFileSync(join(searchDir, `tier0-${tieredEntry.revision}.json`), tieredEntry.tier0Json, "utf8");
      for (const [hex, json] of tieredEntry.shardJsons) {
        writeFileSync(join(searchDir, `shard-${hex}-${tieredEntry.revision}.json`), json, "utf8");
      }
      const graphDir = join(targetOut, "wiki-graph");
      mkdirSync(graphDir, { recursive: true });
      writeFileSync(join(graphDir, `graph-${graphEntry.revision}.json`), graphEntry.json, "utf8");
      const lockedEvidence = lockedEvidenceSnapshot ?? (await readLockedEvidenceSnapshot(root));
      const evidenceDir = join(targetOut, "wiki-evidence", lockedEvidence.revision);
      mkdirSync(evidenceDir, { recursive: true });
      for (const [pageId, pack] of buildAllLockedEvidence(root, lockedEvidence)) {
        writeFileSync(join(evidenceDir, `${pageId}.json`), JSON.stringify(pack), "utf8");
      }
    },
  };
}
