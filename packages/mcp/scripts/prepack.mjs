import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REQUIRED_DIST_REL_PATHS = [
  "cli.mjs",
  "kernels.json",
  "presets/modelslim.json",
  "data/wiki.snapshot.json",
  "data/versions.json",
  "data/search/tier0.json",
  "skills/llm-wiki/SKILL.md",
  "skills/vllm-error-trace/SKILL.md",
];

/**
 * Verifies that `distDir` contains a complete, revision-consistent `@infra-lab/mcp` build:
 * core bundle + sim assets, 64 search shards (`00.json..3f.json`), `versions.json`,
 * portable skills (`llm-wiki` & `vllm-error-trace`), and matching `tier0` <-> `wiki.snapshot`
 * revision hashes.
 */
export function verifyMcpDistDir(distDir) {
  for (const rel of REQUIRED_DIST_REL_PATHS) {
    const abs = join(distDir, rel);
    if (!existsSync(abs) || statSync(abs).size === 0) {
      throw new Error(
        `Missing or empty built artifact: dist/${rel} — run pnpm mcp:build from repo root first`,
      );
    }
  }

  const snapRaw = JSON.parse(readFileSync(join(distDir, "data", "wiki.snapshot.json"), "utf8"));
  const tier0Raw = JSON.parse(readFileSync(join(distDir, "data", "search", "tier0.json"), "utf8"));

  if (typeof snapRaw?.revision !== "string" || snapRaw.revision.trim().length === 0) {
    throw new Error("Invalid dist/data/wiki.snapshot.json: missing non-empty revision hash.");
  }
  if (typeof tier0Raw?.revision !== "string" || tier0Raw.revision.trim().length === 0) {
    throw new Error("Invalid dist/data/search/tier0.json: missing non-empty revision hash.");
  }
  if (snapRaw.revision !== tier0Raw.revision) {
    throw new Error(
      `Revision hash mismatch between wiki.snapshot.json (${snapRaw.revision}) and search/tier0.json (${tier0Raw.revision}).`,
    );
  }
  if (
    typeof snapRaw.pageCount !== "number" ||
    !Array.isArray(tier0Raw.pages) ||
    snapRaw.pageCount !== tier0Raw.pages.length
  ) {
    throw new Error(
      `Page count mismatch between wiki.snapshot.json (${String(snapRaw.pageCount)}) and search/tier0.json (${String(tier0Raw?.pages?.length)}).`,
    );
  }

  const versionsRaw = JSON.parse(readFileSync(join(distDir, "data", "versions.json"), "utf8"));
  if (!Array.isArray(versionsRaw) || versionsRaw.length === 0) {
    throw new Error("Invalid dist/data/versions.json: expected non-empty version slice array.");
  }

  const shardsDir = join(distDir, "data", "search", "shards");
  for (let bucket = 0; bucket < 64; bucket += 1) {
    const hex = bucket.toString(16).padStart(2, "0");
    const shardPath = join(shardsDir, `${hex}.json`);
    if (!existsSync(shardPath) || statSync(shardPath).size === 0) {
      throw new Error(
        `Missing or empty search shard: dist/data/search/shards/${hex}.json — all 64 shards (00..3f) are required`,
      );
    }
    const shardRaw = JSON.parse(readFileSync(shardPath, "utf8"));
    if (shardRaw?.revision !== snapRaw.revision) {
      throw new Error(
        `Search shard ${hex}.json revision (${String(shardRaw?.revision)}) does not match wiki.snapshot.json (${snapRaw.revision}).`,
      );
    }
  }
}

export function runPrepack(argv = process.argv.slice(2)) {
  const scriptsDir = dirname(fileURLToPath(import.meta.url));
  const pkgDir = resolve(scriptsDir, "..");
  const repoRoot = resolve(pkgDir, "..", "..");
  const monorepoBuildScript = join(repoRoot, "scripts", "build-mcp-package.ts");

  const verifyOnly = argv.includes("--verify-only") || process.env.INFRA_LAB_MCP_SKIP_REBUILD === "1";
  const dirFlagIdx = argv.indexOf("--dist-dir");
  const distDir =
    dirFlagIdx >= 0 && argv[dirFlagIdx + 1] ? resolve(argv[dirFlagIdx + 1]) : join(pkgDir, "dist");

  if (!verifyOnly && existsSync(monorepoBuildScript)) {
    const localTsxCli = join(repoRoot, "node_modules", "tsx", "dist", "cli.mjs");
    if (existsSync(localTsxCli)) {
      execFileSync(process.execPath, [localTsxCli, monorepoBuildScript], {
        cwd: repoRoot,
        stdio: "inherit",
      });
    } else {
      const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
      execFileSync(npxCmd, ["tsx", monorepoBuildScript], {
        cwd: repoRoot,
        stdio: "inherit",
        shell: process.platform === "win32",
      });
    }
  }

  verifyMcpDistDir(distDir);
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntry) {
  try {
    runPrepack();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
