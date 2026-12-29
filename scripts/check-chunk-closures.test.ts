import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { TRUSTED_SVG_SCOPE_PLACEHOLDER } from "../src/content/wiki/trusted-svg";
import { sanitizeSvgForBuild } from "./wiki/reader-plugin";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");
const DIST_ASSETS_DIR = path.join(DIST_DIR, "assets");
const DIST_INDEX_HTML = path.join(DIST_DIR, "index.html");

const STATIC_IMPORT_RE =
  /(?:^|[;\n])\s*(?:import(?:\s+[^;"'\n]*?\s+from\s*|\s*\{[^}]*\}\s*from\s*|\s*\*\s*as\s+\w+\s+from\s*|\s*)|export(?:\s*\{[^}]*\}\s*from\s*|\s*\*\s*(?:as\s+\w+\s+)?from\s*))["'](\.[^"']+\.js)["']/gm;

interface ChunkGraph {
  readonly files: readonly string[];
  readonly edges: ReadonlyMap<string, readonly string[]>;
  readonly rawSizes: ReadonlyMap<string, number>;
  readonly gzipSizes: ReadonlyMap<string, number>;
}

function buildStaticChunkGraph(assetsDir: string): ChunkGraph {
  const files = fs
    .readdirSync(assetsDir)
    .filter((f) => f.endsWith(".js"))
    .sort();
  const fileSet = new Set(files);
  const edges = new Map<string, string[]>();
  const rawSizes = new Map<string, number>();
  const gzipSizes = new Map<string, number>();

  for (const file of files) {
    const full = path.join(assetsDir, file);
    const buf = fs.readFileSync(full);
    rawSizes.set(file, buf.byteLength);
    gzipSizes.set(file, gzipSync(buf, { level: 9 }).byteLength);
    const text = buf.toString("utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const deps = new Set<string>();
    STATIC_IMPORT_RE.lastIndex = 0;
    let m = STATIC_IMPORT_RE.exec(text);
    while (m !== null) {
      const target = path.posix.normalize(m[1]!).replace(/^\.\//, "");
      if (fileSet.has(target)) deps.add(target);
      m = STATIC_IMPORT_RE.exec(text);
    }
    edges.set(file, [...deps].sort());
  }

  return { files, edges, rawSizes, gzipSizes };
}

function findChunkByPrefix(files: readonly string[], prefix: string): string {
  const match = files.find((f) => f.startsWith(`${prefix}-`) && f.endsWith(".js"));
  if (!match) {
    throw new Error(`Expected emitted chunk starting with "${prefix}-" in dist/assets`);
  }
  return match;
}

function collectStaticClosure(graph: ChunkGraph, roots: readonly string[]): Set<string> {
  const visited = new Set<string>();
  const stack = [...roots];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const dep of graph.edges.get(cur) ?? []) {
      if (!visited.has(dep)) stack.push(dep);
    }
  }
  return visited;
}

function hasChunkWithPrefix(closure: ReadonlySet<string>, prefix: string): string | undefined {
  for (const file of closure) {
    if (file.startsWith(`${prefix}-`)) return file;
  }
  return undefined;
}

function sumGzipBytes(
  graph: ChunkGraph,
  closure: ReadonlySet<string>,
  exclude?: ReadonlySet<string>,
): number {
  let total = 0;
  for (const file of closure) {
    if (exclude?.has(file)) continue;
    total += graph.gzipSizes.get(file) ?? 0;
  }
  return total;
}

describe("Production bundle static chunk-closure & preload invariants", () => {
  it("enforces zero chunk back-edges, Home Hero decoupling, Inter font preload, and Scene2D split", () => {
    const strict = process.env.CHECK_BUILT_BUNDLES === "1";
    if (!fs.existsSync(DIST_ASSETS_DIR) || !fs.existsSync(DIST_INDEX_HTML)) {
      if (strict) {
        throw new Error(
          `CHECK_BUILT_BUNDLES=1 requires built dist/ at ${DIST_DIR}; run \`pnpm build\` first.`,
        );
      }
      return;
    }

    const graph = buildStaticChunkGraph(DIST_ASSETS_DIR);
    if (!strict && !graph.files.some((f) => f.startsWith("home-directory-meta-"))) {
      // Stale pre-build dist/ during local unit test run; enforced strictly via CHECK_BUILT_BUNDLES=1.
      return;
    }

    // 1. index.html injects <link rel="preload" as="font" type="font/woff2" crossorigin> for emitted Inter Latin WOFF2
    const indexHtml = fs.readFileSync(DIST_INDEX_HTML, "utf8");
    const fontPreloadMatch =
      /<link\b[^>]*rel=["']preload["'][^>]*href=["'](\.\/assets\/inter-latin-wght-normal[^"']+\.woff2)["'][^>]*>/i.exec(
        indexHtml,
      ) ??
      /<link\b[^>]*href=["'](\.\/assets\/inter-latin-wght-normal[^"']+\.woff2)["'][^>]*rel=["']preload["'][^>]*>/i.exec(
        indexHtml,
      );
    expect(
      fontPreloadMatch,
      "dist/index.html must preload emitted inter-latin-wght-normal.woff2",
    ).not.toBeNull();
    const preloadTag = fontPreloadMatch![0];
    expect(preloadTag).toContain('as="font"');
    expect(preloadTag).toContain('type="font/woff2"');
    expect(preloadTag).toContain("crossorigin");
    const preloadedFontRel = fontPreloadMatch![1]!.replace(/^\.\//, "");
    expect(fs.existsSync(path.join(DIST_DIR, preloadedFontRel)), preloadedFontRel).toBe(true);

    // 2. Entry / AppShell closure stays lean (zero Three.js, zero wiki-snapshot, zero yaml, zero heavy sim/doctor/route modules)
    const entryChunk = findChunkByPrefix(graph.files, "index");
    const entryClosure = collectStaticClosure(graph, [entryChunk]);
    for (const forbidden of [
      "three-vendor",
      "wiki-snapshot",
      "sim-yaml-ast",
      "yaml",
      "HomePage",
      "WikiPage",
      "JourneyPage",
      "QuickSearch",
      "cityScene",
      "sim-modelspec",
      "sim-doctor",
      "sim-catalog",
    ]) {
      expect(
        hasChunkWithPrefix(entryClosure, forbidden),
        `Entry / AppShell closure must not statically pull ${forbidden}`,
      ).toBeUndefined();
    }

    // 3. HomePage Hero + MonographLedger decoupled from wiki-snapshot & Three.js
    const homeChunk = findChunkByPrefix(graph.files, "HomePage");
    const homeClosure = collectStaticClosure(graph, [homeChunk]);
    expect(
      hasChunkWithPrefix(homeClosure, "home-directory-meta"),
      "HomePage must consume compact home-directory-meta chunk",
    ).toBeDefined();
    for (const forbidden of [
      "wiki-snapshot",
      "three-vendor",
      "cityScene",
      "sim-doctor",
      "sim-catalog",
      "sim-modelspec",
    ]) {
      expect(
        hasChunkWithPrefix(homeClosure, forbidden),
        `HomePage closure must not statically pull ${forbidden}`,
      ).toBeUndefined();
    }
    const homeMetaChunk = findChunkByPrefix(graph.files, "home-directory-meta");
    expect(
      graph.gzipSizes.get(homeMetaChunk)!,
      "home-directory-meta chunk must stay compact (<= 12 KiB gzip for all 203 directory entries)",
    ).toBeLessThanOrEqual(12 * 1024);

    // 4. cityScene back-edge eliminated: cityScene must NEVER import HomePage or wiki-snapshot
    const cityChunk = findChunkByPrefix(graph.files, "cityScene");
    const cityClosure = collectStaticClosure(graph, [cityChunk]);
    expect(
      hasChunkWithPrefix(cityClosure, "HomePage"),
      "cityScene must not have a chunk back-edge into HomePage",
    ).toBeUndefined();
    expect(
      hasChunkWithPrefix(cityClosure, "wiki-snapshot"),
      "cityScene must not transitively pull wiki-snapshot",
    ).toBeUndefined();
    expect(
      hasChunkWithPrefix(cityClosure, "city-meta"),
      "cityScene should consume leaf city-meta",
    ).toBeDefined();

    // 5. WikiPage & ascendKnobCatalog closures stay free of sim-modelspec, CLI/deploy parser waterfall, Three.js, Graph, and WikiScene
    const wikiChunk = findChunkByPrefix(graph.files, "WikiPage");
    const wikiClosure = collectStaticClosure(graph, [wikiChunk]);
    for (const forbidden of [
      "sim-modelspec",
      "sim-catalog",
      "sim-rules",
      "knobs",
      "ascendKnobCatalog",
      "sim-doctor",
      "hardwareDeployOverlay",
      "three-vendor",
      "WikiCausalGraphView",
      "WikiScene",
    ]) {
      expect(
        hasChunkWithPrefix(wikiClosure, forbidden),
        `WikiPage closure must not statically pull ${forbidden}`,
      ).toBeUndefined();
    }
    const ascendKnobCatalogChunk = findChunkByPrefix(graph.files, "ascendKnobCatalog");
    const ascendKnobCatalogClosure = collectStaticClosure(graph, [ascendKnobCatalogChunk]);
    for (const forbidden of ["sim-modelspec", "sim-rules", "sim-doctor", "sim-yaml-ast", "knobs"]) {
      expect(
        hasChunkWithPrefix(ascendKnobCatalogClosure, forbidden),
        `ascendKnobCatalog lazy closure must not pull ${forbidden}`,
      ).toBeUndefined();
    }
    // Verify built Wiki page chunks carry build-stamped `data-serve-fence-compiled` & trusted-svg registration
    const servePageChunk = graph.files.find(
      (f) => f.startsWith("ascend-env-and-serve-") && f.endsWith(".js"),
    );
    expect(servePageChunk, "dist/assets must emit ascend-env-and-serve-*.js").toBeDefined();
    const servePageText = fs.readFileSync(path.join(DIST_ASSETS_DIR, servePageChunk!), "utf8");
    expect(servePageText).toContain("data-serve-fence-compiled");
    expect(
      graph.files.some((f) => f.startsWith("trusted-svg-")),
      "dist/assets must emit trusted-svg helper chunk consumed by build-stamped diagrams",
    ).toBe(true);

    // 6. WikiScene splits its 7 2D lesson sandboxes into individual React.lazy chunks
    const wikiSceneChunk = findChunkByPrefix(graph.files, "WikiScene");
    const wikiSceneClosure = collectStaticClosure(graph, [wikiSceneChunk]);
    for (const scene2dPrefix of [
      "AttentionQkvScene2D",
      "CollectiveCommScene2D",
      "DcpLseMergerScene2D",
      "KvCpuOffloadScene2D",
      "PcpCausalBalancerScene2D",
      "PdDisaggregationScene2D",
      "SpRowSplitScene2D",
    ]) {
      expect(
        graph.files.some((f) => f.startsWith(`${scene2dPrefix}-`)),
        `dist/assets must emit lazy chunk for ${scene2dPrefix}`,
      ).toBe(true);
      expect(
        hasChunkWithPrefix(wikiSceneClosure, scene2dPrefix),
        `WikiScene must not statically bundle ${scene2dPrefix}`,
      ).toBeUndefined();
    }

    // 7. QuickSearch (Ctrl+K) stays decoupled from wiki-snapshot & yaml AST parser (~68%+ smaller cold closure)
    const quickSearchChunk = findChunkByPrefix(graph.files, "QuickSearch");
    const quickSearchClosure = collectStaticClosure(graph, [quickSearchChunk]);
    for (const forbidden of [
      "wiki-snapshot",
      "sim-yaml-ast",
      "yaml",
      "three-vendor",
      "sim-doctor",
      "sim-modelspec",
      "hardwareDeployOverlay",
    ]) {
      expect(
        hasChunkWithPrefix(quickSearchClosure, forbidden),
        `QuickSearch static closure must not pull ${forbidden}`,
      ).toBeUndefined();
    }
    expect(
      hasChunkWithPrefix(quickSearchClosure, "sim-redactor-fast"),
      "QuickSearch must consume compact synchronous sim-redactor-fast chunk",
    ).toBeDefined();
    expect(
      graph.files.some((f) => f.startsWith("sim-yaml-ast-")),
      "dist/assets must emit lazy sim-yaml-ast chunk for multi-document YAML AST redaction",
    ).toBe(true);
    const quickSearchAboveEntryGz = sumGzipBytes(graph, quickSearchClosure, entryClosure);
    expect(
      quickSearchAboveEntryGz,
      `QuickSearch above Entry must stay compact (<= 70 KiB gzip, was 199.15 KiB; got ${(quickSearchAboveEntryGz / 1024).toFixed(2)} KiB)`,
    ).toBeLessThanOrEqual(70 * 1024);

    // 8. ExperiencePage shell & standalone hardware entry stay decoupled from simulator bundles
    const expChunk = findChunkByPrefix(graph.files, "ExperiencePage");
    const expClosure = collectStaticClosure(graph, [expChunk]);
    for (const forbidden of [
      "wiki-snapshot",
      "three-vendor",
      "hardwareDeployOverlay",
      "qwen-frame",
      "sim-modelspec",
      "sim-yaml-ast",
    ]) {
      expect(
        hasChunkWithPrefix(expClosure, forbidden),
        `ExperiencePage static closure must not pull ${forbidden}`,
      ).toBeUndefined();
    }

    const hardwareChunk = graph.files.find(
      (f) => /^hardware-[A-Za-z0-9_-]{8}\.js$/.test(f) && !f.startsWith("hardware-devices-"),
    );
    expect(hardwareChunk, "dist/assets must emit standalone hardware-*.js entry chunk").toBeDefined();
    const hardwareClosure = collectStaticClosure(graph, [hardwareChunk!]);
    expect(
      hasChunkWithPrefix(hardwareClosure, "sim-supernode-cards"),
      "Standalone hardware chunk should consume compact sim-supernode-cards leaf",
    ).toBeDefined();
    for (const forbidden of [
      "sim-modelspec",
      "sim-catalog",
      "sim-rules",
      "sim-doctor",
      "sim-redactor-fast",
      "sim-yaml-ast",
      "wiki-snapshot",
      "InferenceWorkbench",
    ]) {
      expect(
        hasChunkWithPrefix(hardwareClosure, forbidden),
        `Standalone hardware entry chunk closure must not pull ${forbidden}`,
      ).toBeUndefined();
    }

    // 9. Sanity budget check: incremental HomePage JS above Entry stays well under 35 KiB gzip (was ~106 KiB)
    const homeAboveEntryGz = sumGzipBytes(graph, homeClosure, entryClosure);
    expect(homeAboveEntryGz).toBeLessThan(35 * 1024);

    // 10. Wave 4 Track B — Zero Model/Workbench chunk back-edges & clean Stage 01 / modelspec / catalog decoupling
    const modelCatalogChunk = findChunkByPrefix(graph.files, "ModelCatalogExplorer");
    const modelCatalogClosure = collectStaticClosure(graph, [modelCatalogChunk]);
    for (const forbidden of [
      "qwen-frame",
      "wiki-snapshot",
      "hardwareDeployOverlay",
      "sim-doctor",
      "sim-yaml-ast",
      "three-vendor",
    ]) {
      expect(
        hasChunkWithPrefix(modelCatalogClosure, forbidden),
        `ModelCatalogExplorer static closure must not pull ${forbidden}`,
      ).toBeUndefined();
    }

    const modelSceneChunk = findChunkByPrefix(graph.files, "ModelScene");
    const modelSceneClosure = collectStaticClosure(graph, [modelSceneChunk]);
    expect(
      hasChunkWithPrefix(modelSceneClosure, "ModelCatalogExplorer"),
      "ModelScene must not have a chunk back-edge into ModelCatalogExplorer",
    ).toBeUndefined();
    expect(
      hasChunkWithPrefix(modelSceneClosure, "sim-yaml-ast"),
      "ModelScene must not statically pull sim-yaml-ast",
    ).toBeUndefined();
    expect(
      hasChunkWithPrefix(modelSceneClosure, "model-scene-leaf"),
      "ModelScene should consume leaf model-scene-leaf",
    ).toBeDefined();

    const mountDeployChunk = findChunkByPrefix(graph.files, "mountDeploymentScene");
    const mountDeployClosure = collectStaticClosure(graph, [mountDeployChunk]);
    expect(
      hasChunkWithPrefix(mountDeployClosure, "InferenceWorkbench"),
      "mountDeploymentScene must not have a chunk back-edge into InferenceWorkbench",
    ).toBeUndefined();
    expect(
      hasChunkWithPrefix(mountDeployClosure, "sim-yaml-ast"),
      "mountDeploymentScene must not statically pull sim-yaml-ast",
    ).toBeUndefined();
    expect(
      hasChunkWithPrefix(mountDeployClosure, "wb-scene-leaf"),
      "mountDeploymentScene should consume leaf wb-scene-leaf",
    ).toBeDefined();

    const simModelspecChunk = graph.files.find(
      (f) => f.startsWith("sim-modelspec-") && !f.startsWith("sim-modelspec-extract-") && f.endsWith(".js"),
    );
    expect(simModelspecChunk, "dist/assets must emit sim-modelspec-*.js").toBeDefined();
    const simModelspecClosure = collectStaticClosure(graph, [simModelspecChunk!]);
    expect(
      hasChunkWithPrefix(simModelspecClosure, "sim-yaml-ast"),
      "sim-modelspec must not statically pull sim-yaml-ast",
    ).toBeUndefined();
    expect(
      hasChunkWithPrefix(simModelspecClosure, "sim-modelspec-extract"),
      "sim-modelspec must not depend on sim-modelspec-extract",
    ).toBeUndefined();

    const wbChunk = findChunkByPrefix(graph.files, "InferenceWorkbench");
    const wbClosure = collectStaticClosure(graph, [wbChunk]);
    for (const forbidden of [
      "RuntimeStage",
      "RuntimeEvidence",
      "ScoreStageV25",
      "PerformanceStageV25",
      "SettingsDrawer",
      "aisBenchMetrics",
      "workbenchV2Query",
      "workbenchWorkerRuntime",
      "three-vendor",
      "wiki-snapshot",
    ]) {
      expect(
        hasChunkWithPrefix(wbClosure, forbidden),
        `InferenceWorkbench Stage 01 static closure must not pull ${forbidden}`,
      ).toBeUndefined();
    }

    // 11. Stage 1 Workshop (/#/journey) cold-start decoupling: never eagerly pulls sim-modelspec,
    // wiki-snapshot, lazy RPG dialogue/HUD, probes, stageScripts, modals, docks, or 2D cinema films.
    const journeyChunk = findChunkByPrefix(graph.files, "JourneyPage");
    const journeyClosure = collectStaticClosure(graph, [journeyChunk]);
    for (const forbidden of [
      "sim-modelspec",
      "wiki-snapshot",
      "RpgDialogueHud",
      "npcDialogue",
      "ProbeHoverCard",
      "stageScripts",
      "WorldMapModal",
      "GuildPavilionDrawer",
      "Docks",
      "Film",
      "cinema",
      "sky-cinema-1to4",
      "sky-cinema-5to8",
    ]) {
      expect(
        hasChunkWithPrefix(journeyClosure, forbidden),
        `JourneyPage cold static closure must not pull ${forbidden}`,
      ).toBeUndefined();
    }

    // 11b. Lazy Journey interaction chunks (RpgDialogueHud / ProbeHoverCard / Docks) must rely on
    // the lightweight sim-demo-presets leaf and never pull the 800+ KiB sim-modelspec chunk.
    for (const lazyPrefix of ["RpgDialogueHud", "ProbeHoverCard", "Docks"]) {
      const lazyChunk = findChunkByPrefix(graph.files, lazyPrefix);
      const lazyClosure = collectStaticClosure(graph, [lazyChunk]);
      expect(
        hasChunkWithPrefix(lazyClosure, "sim-modelspec"),
        `${lazyPrefix} lazy static closure must not pull sim-modelspec`,
      ).toBeUndefined();
    }
  });

  it("sanitizeSvgForBuild covers every SVG in wiki/diagrams/ with preserved <text>/<tspan> whitespace and rejects forged placeholders", () => {
    const diagDir = path.join(ROOT, "wiki", "diagrams");
    const svgFiles = fs
      .readdirSync(diagDir)
      .filter((f) => f.endsWith(".svg"))
      .sort();
    expect(svgFiles.length).toBeGreaterThan(600);

    for (const file of svgFiles) {
      const raw = fs.readFileSync(path.join(diagDir, file), "utf8");
      const built = sanitizeSvgForBuild(raw);
      expect(built, `sanitizeSvgForBuild failed on ${file}`).not.toBeNull();
      expect(built!.trustedSvg.startsWith("<svg")).toBe(true);
      expect(built!.trustedSvg).not.toMatch(/<script\b|<foreignObject\b|javascript:/i);
    }

    const wsSvg =
      '<svg viewBox="0 0 100 40"><defs><marker id="m1" viewBox="0 0 10 10" refX="5" refY="5"><path d="M0 0 L10 5 L0 10"/></marker></defs><path d="M0 10 L80 10" marker-end="url(#m1)"/><text x="4" y="16">  A   <tspan>  B  </tspan>  C </text></svg>';
    const builtWs = sanitizeSvgForBuild(wsSvg)!;
    expect(builtWs).not.toBeNull();
    expect(builtWs.hasScopedIds).toBe(true);
    expect(builtWs.trustedSvg).toContain(">  A   <tspan>  B  </tspan>  C </text>");

    const forged = `<svg viewBox="0 0 10 10"><script>alert(1)</script><rect id="${TRUSTED_SVG_SCOPE_PLACEHOLDER}x" onclick="evil()"/></svg>`;
    expect(sanitizeSvgForBuild(forged)).toBeNull();
  });
});
