/**
 * pnpm mcp:build
 *
 * Builds the standalone, zero-clone `@infra-lab/mcp` package under `packages/mcp/dist/`:
 *   1. Bundles `packages/mcp/src/cli.ts` -> `packages/mcp/dist/cli.mjs` (Node ESM, zero runtime deps)
 *      using Vite/Rolldown SSR mode with a `createRequire` banner for CJS-compat internals (`yaml`).
 *   2. Copies & minifies required `SimJsonLoader` data files (`kernels.json`, `presets/modelslim.json`,
 *      and any other `new URL("./...", import.meta.url)` sim JSON referenced in the bundle).
 *   3. Emits pre-composed `dist/data/wiki.snapshot.json` (all live pages + version slices + English hints)
 *      and tiered search shards `dist/data/search/{tier0.json,shards/00..3f.json}`.
 *   4. Packages portable agent skill templates under `dist/skills/{llm-wiki,vllm-error-trace}/`.
 *   5. Verifies strict bundle purity (0 Three.js / React / Playwright / Vite / KaTeX / gray-matter).
 */
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import type { SnapshotWikiPageRecord, WikiSnapshotPayload } from "../packages/mcp/src/snapshot-wiki";
import type { PageType } from "../src/content/wiki/schema";
import { buildIndexFromComposedPages } from "../src/content/wiki/search-core";
import { encodeTieredSearchIndex } from "../src/content/wiki/tiered-index";
import { readLiveAgentPagesFromDisk } from "./wiki/agent-access";
import { loadPages, loadVersionSlices, PAGE_DIRS } from "./wiki/pages";

const FORBIDDEN_BUNDLE_MARKERS: readonly { label: string; pattern: RegExp }[] = [
  { label: "three.js", pattern: /THREE\.WebGLRenderer|three\/build\/three/i },
  { label: "react-dom", pattern: /react-dom\/client|createRoot\s*\(/ },
  { label: "playwright", pattern: /@playwright\/test|playwright-core/ },
  { label: "katex", pattern: /katex__html|katex-mathml/ },
  { label: "gray-matter", pattern: /gray-matter/ },
  { label: "vite-client", pattern: /@vite\/client/ },
];

const FORBIDDEN_DIST_EXTENSIONS = new Set([".glb", ".wasm", ".webp", ".png", ".jpg", ".jpeg", ".woff2"]);

function assertNoWebsiteAssetsInDist(dir: string, distRoot: string): void {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = full.slice(distRoot.length + 1).replace(/\\/g, "/");
    const st = statSync(full);
    if (st.isDirectory()) {
      if (name === "experiences" || name === "draco" || name === "wiki-illustrations") {
        throw new Error(`Bundle purity violation: forbidden website directory in packages/mcp/dist: ${rel}`);
      }
      assertNoWebsiteAssetsInDist(full, distRoot);
    } else {
      const dot = name.lastIndexOf(".");
      const ext = dot >= 0 ? name.slice(dot).toLowerCase() : "";
      if (FORBIDDEN_DIST_EXTENSIONS.has(ext)) {
        throw new Error(
          `Bundle purity violation: forbidden binary website asset in packages/mcp/dist: ${rel}`,
        );
      }
    }
  }
}

const SIM_ASSET_SOURCES: Readonly<Record<string, string>> = {
  "kernels.json": "src/sim/pareto/a3/kernels.json",
  "presets/modelslim.json": "src/sim/modelspec/presets/modelslim.json",
  "public.json": "src/sim/pareto/a3/public.json",
  "forwardWindows.json": "src/sim/pareto/a3/forwardWindows.json",
};

function writeMinifiedJson(srcPath: string, dstPath: string): number {
  const parsed: unknown = JSON.parse(readFileSync(srcPath, "utf8"));
  const compact = JSON.stringify(parsed);
  mkdirSync(dirname(dstPath), { recursive: true });
  writeFileSync(dstPath, compact, "utf8");
  return Buffer.byteLength(compact, "utf8");
}

function copyPortableSkills(root: string, distDir: string): string[] {
  const skillsDist = join(distDir, "skills");
  mkdirSync(skillsDist, { recursive: true });
  const entries: readonly { name: string; src: string }[] = [
    { name: "llm-wiki", src: join(root, "skills", "llm-wiki") },
    { name: "vllm-error-trace", src: join(root, "skills", "vllm-error-trace") },
  ];
  const copied: string[] = [];
  for (const entry of entries) {
    if (!existsSync(join(entry.src, "SKILL.md"))) {
      throw new Error(`Missing portable skill source: ${entry.src}`);
    }
    const dst = join(skillsDist, entry.name);
    cpSync(entry.src, dst, { recursive: true, force: true });
    copied.push(entry.name);
  }
  return copied;
}

export function assertCleanWikiPagesForMcpBuild(root: string): void {
  const wikiRoot = join(root, "wiki");
  if (PAGE_DIRS.some((dir) => existsSync(join(wikiRoot, dir)))) {
    const { problems } = loadPages(wikiRoot, { includeSlices: false });
    if (problems.length > 0) {
      const detail = problems.map((p) => `${p.file}: ${p.message}`).join("; ");
      throw new Error(
        `Cannot build @infra-lab/mcp with malformed wiki pages (${problems.length}): ${detail}`,
      );
    }
  }
}

function emitWikiSnapshotAndTieredSearch(
  root: string,
  distDir: string,
): {
  pageCount: number;
  revision: string;
  snapshotBytes: number;
  tier0Bytes: number;
  shardCount: number;
} {
  assertCleanWikiPagesForMcpBuild(root);
  const livePages = readLiveAgentPagesFromDisk(root);
  const hash = createHash("sha256");
  for (const p of [...livePages].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    hash.update(`${p.id}\0${p.file}\0${p.text}\0${p.verified.join(",")}\n`);
  }
  const revision = hash.digest("hex");

  const records: SnapshotWikiPageRecord[] = livePages.map((p) => ({
    id: p.id,
    type: p.type,
    title: p.title,
    ...(p.displayTitle ? { displayTitle: p.displayTitle } : {}),
    summary: p.summary,
    aliases: [...p.aliases],
    asciiAliases: [...(p.asciiAliases ?? [])],
    enSummary: p.enSummary ?? "",
    chapters: [...p.chapters],
    evidence: p.evidence,
    verified: [...p.verified],
    file: p.file,
    ...(p.legacyIds?.length ? { legacyIds: [...p.legacyIds] } : {}),
    relations: p.relations,
    backlinks: p.backlinks,
    text: p.text,
  }));

  const snapshot: WikiSnapshotPayload = {
    version: 1,
    revision,
    pageCount: records.length,
    pages: records,
  };

  const dataDir = join(distDir, "data");
  const searchDir = join(dataDir, "search");
  const shardsDir = join(searchDir, "shards");
  mkdirSync(shardsDir, { recursive: true });

  const snapshotJson = JSON.stringify(snapshot);
  writeFileSync(join(dataDir, "wiki.snapshot.json"), snapshotJson, "utf8");
  // Preserve the structured matrix and slice-local evidence indices for the offline CLI.
  const { slices } = loadVersionSlices(join(root, "wiki"));
  writeFileSync(
    join(dataDir, "versions.json"),
    JSON.stringify([...slices.values()].map(({ slice }) => slice)),
    "utf8",
  );

  const searchIndex = buildIndexFromComposedPages(
    livePages.map((p) => ({
      id: p.id,
      type: p.type,
      file: p.file,
      legacyIds: p.legacyIds,
      title: p.title,
      displayTitle: p.displayTitle,
      aliases: [...p.aliases],
      summary: p.summary,
      chapters: [...p.chapters],
      evidence: p.evidence,
      relations: p.relations,
      related: p.related,
      text: p.indexText !== undefined ? p.indexText : p.text,
    })),
  );
  const pageTypesById = new Map<string, PageType>(livePages.map((p) => [p.id, p.type]));
  const encoded = encodeTieredSearchIndex(searchIndex, revision, pageTypesById);

  const tier0Json = JSON.stringify(encoded.tier0);
  writeFileSync(join(searchDir, "tier0.json"), tier0Json, "utf8");

  const shardEntries = Object.entries(encoded.shards);
  for (const [hex, payload] of shardEntries) {
    writeFileSync(join(shardsDir, `${hex}.json`), JSON.stringify(payload), "utf8");
  }

  return {
    pageCount: records.length,
    revision,
    snapshotBytes: Buffer.byteLength(snapshotJson, "utf8"),
    tier0Bytes: Buffer.byteLength(tier0Json, "utf8"),
    shardCount: shardEntries.length,
  };
}

export async function buildMcpPackage(root = process.cwd()): Promise<void> {
  const resolvedRoot = resolve(root);
  const pkgDir = join(resolvedRoot, "packages", "mcp");
  const distDir = join(pkgDir, "dist");
  const entry = join(pkgDir, "src", "cli.ts");

  if (!existsSync(entry)) {
    throw new Error(`Missing MCP CLI entry: ${entry}`);
  }
  assertCleanWikiPagesForMcpBuild(resolvedRoot);
  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(distDir, { recursive: true });

  await build({
    root: resolvedRoot,
    configFile: false,
    logLevel: "warn",
    resolve: {
      alias: { "@": join(resolvedRoot, "src") },
    },
    ssr: {
      noExternal: true,
    },
    build: {
      ssr: entry,
      target: "node22",
      outDir: distDir,
      emptyOutDir: true,
      copyPublicDir: false,
      minify: true,
      sourcemap: false,
      rolldownOptions: {
        external: [/^node:/],
        output: {
          format: "esm",
          entryFileNames: "cli.mjs",
          codeSplitting: false,
        },
      },
    },
  });

  const cliPath = join(distDir, "cli.mjs");
  if (!existsSync(cliPath)) {
    throw new Error(`Expected built CLI at ${cliPath}`);
  }

  // Inject shebang + ESM createRequire shim so bundled CJS modules (e.g. yaml) never crash
  // with `Dynamic require of "process" is not supported` in isolated zero-node_modules execution.
  const rawBundle = readFileSync(cliPath, "utf8").replace(/^#!.*\r?\n/, "");
  const banner = [
    "#!/usr/bin/env node",
    'import { createRequire as __infraLabCreateRequire } from "node:module";',
    "const require = __infraLabCreateRequire(import.meta.url);",
    "",
  ].join("\n");
  const finalBundle = `${banner}${rawBundle}`;
  writeFileSync(cliPath, finalBundle, "utf8");
  try {
    chmodSync(cliPath, 0o755);
  } catch {
    // Windows chmod no-op
  }

  // Strict purity check: reject heavy frontend/browser/build deps in standalone MCP bundle.
  for (const rule of FORBIDDEN_BUNDLE_MARKERS) {
    if (rule.pattern.test(finalBundle)) {
      throw new Error(
        `Bundle purity violation: packages/mcp/dist/cli.mjs references forbidden ${rule.label}`,
      );
    }
  }

  // Copy & minify SimJsonLoader datasets referenced via `new URL("./...", import.meta.url)`.
  const copiedAssets: string[] = [];
  const requiredRelAssets = new Set<string>(["kernels.json", "presets/modelslim.json"]);
  for (const m of finalBundle.matchAll(
    /new URL\(\s*["']\.\/([^"']+\.json)["']\s*,\s*import\.meta\.url\s*\)/g,
  )) {
    if (m[1]) requiredRelAssets.add(m[1]);
  }
  for (const rel of requiredRelAssets) {
    const srcRel = SIM_ASSET_SOURCES[rel];
    if (!srcRel) {
      throw new Error(`Unhandled relative JSON asset referenced in cli.mjs: ./${rel}`);
    }
    const srcAbs = join(resolvedRoot, srcRel);
    const dstAbs = join(distDir, rel);
    writeMinifiedJson(srcAbs, dstAbs);
    copiedAssets.push(rel);
  }

  const wikiStats = emitWikiSnapshotAndTieredSearch(resolvedRoot, distDir);
  const skills = copyPortableSkills(resolvedRoot, distDir);
  assertNoWebsiteAssetsInDist(distDir, distDir);

  const rootLicense = join(resolvedRoot, "LICENSE");
  if (existsSync(rootLicense)) {
    copyFileSync(rootLicense, join(pkgDir, "LICENSE"));
  }

  const cliKb = (statSync(cliPath).size / 1024).toFixed(1);
  console.log(
    `[mcp:build] Built packages/mcp/dist/cli.mjs (${cliKb} KB) | ` +
      `wiki=${wikiStats.pageCount} pages (rev=${wikiStats.revision.slice(0, 10)}, ` +
      `snapshot=${(wikiStats.snapshotBytes / 1024).toFixed(1)} KB, tier0=${(wikiStats.tier0Bytes / 1024).toFixed(1)} KB, ` +
      `${wikiStats.shardCount} shards) | simAssets=${copiedAssets.join(", ")} | skills=${skills.join(", ")}`,
  );
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntry) {
  void buildMcpPackage(process.cwd());
}
