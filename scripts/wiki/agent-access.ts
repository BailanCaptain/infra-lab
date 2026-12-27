import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildEnglishSummary, extractAsciiAliases } from "../../packages/mcp/src/english-meta";
import {
  handleRpc,
  MAX_STARTUP_LOG_BYTES,
  normalizeStartupLogText,
  type RpcMessage,
  type RpcReply,
  TOOLS,
} from "../../packages/mcp/src/rpc-core";
import {
  type AgentEdge,
  type AgentHit,
  type AgentPage,
  type AgentWiki,
  type AgentWikiSource,
  buildAgentHit,
  createSnapshotAgentWiki,
  makeAgentWiki,
  type SnapshotWikiPageRecord,
  type WikiSnapshotPayload,
} from "../../packages/mcp/src/snapshot-wiki";
import {
  getWorkbenchEngine,
  registerWorkbenchEngine,
  registerWorkbenchFallbackResolver,
  type WorkbenchEngine,
} from "../../packages/mcp/src/workbench-eval";
import {
  ASCEND_CARD_IDS,
  CATALOG_PRESET_IDS,
  WORKBENCH_PRESET_IDS,
} from "../../packages/mcp/src/workbench-schema";
import { deriveParamDisplayTitle } from "../../src/content/wiki/param-display";
import { registrySchema } from "../../src/content/wiki/schema";
import { SLICE_DIR } from "../../src/content/wiki/slices";
import { buildRegistry } from "./build";
import {
  composeRawMarkdownFromParsed,
  composeRawMarkdownWithSlice,
  composeWikiPage,
  loadPages,
  loadVersionSlices,
  PAGE_DIRS,
} from "./pages";

export {
  type AgentEdge,
  type AgentHit,
  type AgentPage,
  type AgentWiki,
  type AgentWikiSource,
  ASCEND_CARD_IDS,
  buildAgentHit,
  buildEnglishSummary,
  CATALOG_PRESET_IDS,
  createSnapshotAgentWiki,
  extractAsciiAliases,
  getWorkbenchEngine,
  handleRpc,
  MAX_STARTUP_LOG_BYTES,
  makeAgentWiki,
  normalizeStartupLogText,
  type RpcMessage,
  type RpcReply,
  registerWorkbenchEngine,
  type SnapshotWikiPageRecord,
  TOOLS,
  type WikiSnapshotPayload,
  WORKBENCH_PRESET_IDS,
  type WorkbenchEngine,
};

let rawHookInstalled = false;

/**
 * Installs an idempotent Node ESM/CJS loader hook so Vite `?raw` imports (such as
 * `src/sim/modelspec/support/*.csv?raw`) load cleanly when invoked under Node + `tsx`.
 */
export function registerRawQueryHook(): void {
  if (rawHookInstalled || typeof registerHooks !== "function") return;
  rawHookInstalled = true;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.endsWith("?raw")) {
        const base = nextResolve(specifier.slice(0, -4), context);
        return { ...base, url: `${base.url}?raw`, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.endsWith("?raw")) {
        const filePath = fileURLToPath(url.slice(0, -4));
        const text = readFileSync(filePath, "utf8");
        return {
          format: "module",
          source: `export default ${JSON.stringify(text)};`,
          shortCircuit: true,
        };
      }
      return nextLoad(url, context);
    },
  });
}

let preloadPromise: Promise<WorkbenchEngine> | null = null;

/**
 * Preloads the exact Inference Workbench engine for `ascend_evaluate_workbench` without
 * introducing a top-level static `?raw` import that would break `tsx scripts/wiki-find.ts`.
 */
export async function preloadWorkbenchEngine(): Promise<WorkbenchEngine> {
  if (preloadPromise) return preloadPromise;
  registerRawQueryHook();
  preloadPromise = Promise.all([
    import("../../src/sim/pareto/a3/workbenchTrace"),
    import("../../src/sim/pareto/a3/deployPackTar"),
    import("../../src/sim/modelspec/support"),
    import("../../src/sim/pareto/a3/clockSupport"),
  ]).then(([wb, tar, sup, clk]) => {
    const engine: WorkbenchEngine = {
      evaluateWorkbenchDeployment: wb.evaluateWorkbenchDeployment,
      deployPackTar: tar.deployPackTar,
      buildRoleServeCommand: tar.buildRoleServeCommand,
      ascendSupport: sup.ascendSupport,
      diagnoseClockSupport: clk.diagnoseClockSupport,
    };
    registerWorkbenchEngine(engine);
    return engine;
  });
  return preloadPromise;
}

// Synchronous fallback under `node --import tsx` if a caller invokes `ascend_evaluate_workbench`
// directly without calling `preloadWorkbenchEngine()` first.
registerWorkbenchFallbackResolver(() => {
  try {
    registerRawQueryHook();
    const req = createRequire(import.meta.url);
    const wb = req(
      "../../src/sim/pareto/a3/workbenchTrace.ts",
    ) as typeof import("../../src/sim/pareto/a3/workbenchTrace");
    const tar = req(
      "../../src/sim/pareto/a3/deployPackTar.ts",
    ) as typeof import("../../src/sim/pareto/a3/deployPackTar");
    const sup = req(
      "../../src/sim/modelspec/support/index.ts",
    ) as typeof import("../../src/sim/modelspec/support");
    const clk = req(
      "../../src/sim/pareto/a3/clockSupport.ts",
    ) as typeof import("../../src/sim/pareto/a3/clockSupport");
    return {
      evaluateWorkbenchDeployment: wb.evaluateWorkbenchDeployment,
      deployPackTar: tar.deployPackTar,
      buildRoleServeCommand: tar.buildRoleServeCommand,
      ascendSupport: sup.ascendSupport,
      diagnoseClockSupport: clk.diagnoseClockSupport,
    };
  } catch {
    return null;
  }
});

/**
 * Live zero-divergence wiki loader shared by MCP (`wiki:mcp`), `wiki:find`, and `mcp:build`.
 * Builds registry metadata, backlinks, and version-sliced bodies directly from
 * live `wiki/{concepts,features,params,sources,prs}/*.md` + `wiki/slices/*.yaml`.
 */
export function readLiveAgentPagesFromDisk(root: string): AgentPage[] {
  const wikiRoot = join(root, "wiki");
  const hasLiveWikiDirs = PAGE_DIRS.some((dir) => existsSync(join(wikiRoot, dir)));
  if (hasLiveWikiDirs) {
    const { pages: rawLoaded } = loadPages(wikiRoot, { includeSlices: false });
    if (rawLoaded.length > 0) {
      const { slices, problems: sliceProblems } = loadVersionSlices(wikiRoot);
      if (sliceProblems.length > 0) {
        const detail = sliceProblems.map((p) => `${p.file}: ${p.message}`).join("; ");
        throw new Error(`Version slice parse failed (${sliceProblems.length}): ${detail}`);
      }
      const composed = rawLoaded.map((page) => {
        const rawText = readFileSync(join(wikiRoot, page.file), "utf8");
        const sliceEntry = slices.get(page.fm.id);
        const composedPage = sliceEntry ? composeWikiPage(page, sliceEntry.slice) : page;
        const effectiveText = sliceEntry
          ? composeRawMarkdownFromParsed(page, rawText, sliceEntry.slice)
          : rawText;
        return { composedPage, effectiveText, body: composedPage.body.trim() };
      });
      const registry = buildRegistry(composed.map((c) => c.composedPage));
      const byFile = new Map(composed.map((c) => [c.composedPage.file, c]));
      return registry.pages.map((entry) => {
        const item = byFile.get(entry.file);
        const body = item?.body ?? "";
        const effectiveText = item?.effectiveText ?? "";
        const derived = deriveParamDisplayTitle(entry, body);
        const pageWithTitle = {
          ...entry,
          ...(derived !== entry.title ? { displayTitle: derived } : {}),
        };
        const asciiAliases = extractAsciiAliases(pageWithTitle);
        return {
          ...pageWithTitle,
          asciiAliases,
          enSummary: buildEnglishSummary(pageWithTitle, asciiAliases),
          text: effectiveText,
          indexText: item ? body : effectiveText,
        };
      });
    }
  }
  const registry = registrySchema.parse(
    JSON.parse(readFileSync(join(root, "src/content/wiki/registry.json"), "utf8")),
  );
  const { slices, problems: sliceProblems } = loadVersionSlices(wikiRoot);
  if (sliceProblems.length > 0) {
    const detail = sliceProblems.map((p) => `${p.file}: ${p.message}`).join("; ");
    throw new Error(`Version slice parse failed (${sliceProblems.length}): ${detail}`);
  }
  return registry.pages.map((page) => {
    const rawText = readFileSync(join(wikiRoot, page.file), "utf8");
    const sliceEntry = slices.get(page.id);
    const effectiveText = sliceEntry
      ? composeRawMarkdownWithSlice(page.file, rawText, sliceEntry.slice)
      : rawText;
    const derived = deriveParamDisplayTitle(page, effectiveText);
    const pageWithTitle = {
      ...page,
      ...(derived !== page.title ? { displayTitle: derived } : {}),
    };
    const asciiAliases = extractAsciiAliases(pageWithTitle);
    return {
      ...pageWithTitle,
      asciiAliases,
      enSummary: buildEnglishSummary(pageWithTitle, asciiAliases),
      text: effectiveText,
      indexText: effectiveText,
    };
  });
}

function computeLiveWikiStamp(root: string): string {
  const wikiRoot = join(root, "wiki");
  const parts: string[] = [];
  for (const dir of PAGE_DIRS) {
    const fullDir = join(wikiRoot, dir);
    if (!existsSync(fullDir)) continue;
    for (const name of readdirSync(fullDir)
      .filter((n) => n.endsWith(".md"))
      .sort()) {
      const st = statSync(join(fullDir, name));
      parts.push(`${dir}/${name}:${st.mtimeMs}:${st.size}`);
    }
  }
  const slicesDir = join(wikiRoot, SLICE_DIR);
  if (existsSync(slicesDir)) {
    for (const name of readdirSync(slicesDir)
      .filter((n) => n.endsWith(".yaml"))
      .sort()) {
      const st = statSync(join(slicesDir, name));
      parts.push(`${SLICE_DIR}/${name}:${st.mtimeMs}:${st.size}`);
    }
  }
  if (parts.length === 0) {
    const regPath = join(root, "src/content/wiki/registry.json");
    if (existsSync(regPath)) {
      const regStat = statSync(regPath);
      parts.push(`reg:${regStat.mtimeMs}:${regStat.size}`);
    }
  }
  return parts.join("|");
}

/** Build a live read-only wiki view directly from disk markdown + version slices. */
export function loadAgentWiki(root: string): AgentWiki {
  return makeAgentWiki(readLiveAgentPagesFromDisk(root));
}

/** Lazy mtime+size-cached wiki loader: live edits take effect immediately; pure sim tools do zero wiki I/O. */
export function createCachedAgentWikiLoader(root: string): () => AgentWiki {
  let cached: { stamp: string; wiki: AgentWiki } | undefined;
  return () => {
    const nextStamp = computeLiveWikiStamp(root);
    if (cached && cached.stamp === nextStamp) {
      return cached.wiki;
    }
    const wiki = makeAgentWiki(readLiveAgentPagesFromDisk(root));
    cached = { stamp: nextStamp, wiki };
    return wiki;
  };
}
