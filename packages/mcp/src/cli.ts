import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { redactSensitiveText } from "../../../server/tool-evidence";
import { ascendSupport } from "../../../src/sim/modelspec/support";
import { diagnoseClockSupport } from "../../../src/sim/pareto/a3/clockSupport";
import { buildRoleServeCommand, deployPackTar } from "../../../src/sim/pareto/a3/deployPackTar";
import { evaluateWorkbenchDeployment } from "../../../src/sim/pareto/a3/workbenchTrace";
import { handleRpc, TOOLS } from "./rpc-core";
import { runSkillsCli } from "./skills-cli";
import { type AgentWiki, createSnapshotAgentWiki } from "./snapshot-wiki";
import { registerWorkbenchEngine } from "./workbench-eval";
import { CATALOG_PRESET_IDS } from "./workbench-schema";

// Register the statically bundled Workbench engine (with Vite-inlined support CSVs).
registerWorkbenchEngine({
  evaluateWorkbenchDeployment,
  deployPackTar,
  buildRoleServeCommand,
  ascendSupport,
  diagnoseClockSupport,
});

const PACKAGE_VERSION = "0.1.0";

function resolveDistDir(): string {
  return dirname(fileURLToPath(import.meta.url));
}

function readSnapshotPageCount(dataDir: string): number | null {
  const tier0Path = join(dataDir, "search", "tier0.json");
  if (existsSync(tier0Path)) {
    try {
      const parsed = JSON.parse(readFileSync(tier0Path, "utf8")) as { pages?: unknown[] };
      if (Array.isArray(parsed.pages)) return parsed.pages.length;
    } catch {
      // Fallback below
    }
  }
  const snapPath = join(dataDir, "wiki.snapshot.json");
  if (existsSync(snapPath)) {
    try {
      const parsed = JSON.parse(readFileSync(snapPath, "utf8")) as { pageCount?: number };
      if (typeof parsed.pageCount === "number") return parsed.pageCount;
    } catch {
      return null;
    }
  }
  return null;
}

function printHelp(dataDir: string): void {
  const pageCount = readSnapshotPageCount(dataDir);
  const stats = `${pageCount ?? "?"} wiki pages | ${CATALOG_PRESET_IDS.length} models | ${TOOLS.length} read-only MCP tools`;
  console.log(
    [
      `@infra-lab/mcp v${PACKAGE_VERSION} (${stats})`,
      "Standalone zero-clone read-only MCP server for vLLM & Huawei Ascend (vLLM-Ascend).",
      "",
      "Usage:",
      "  infra-lab-mcp [serve]                                       Start stdio JSON-RPC 2.0 MCP server",
      "  infra-lab-mcp skills list                                   List bundled portable agent skills",
      "  infra-lab-mcp skills install --target <claude|codex|cursor> [--dir <path>] [--force] [--json]",
      "  infra-lab-mcp --version | --help                            Show version or usage",
    ].join("\n"),
  );
}

function startStdioMcpServer(dataDir: string): void {
  let wiki: AgentWiki | null = null;
  const getWiki = (): AgentWiki => {
    if (!wiki) wiki = createSnapshotAgentWiki(dataDir);
    return wiki;
  };

  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    const clean = line.replace(/^\uFEFF/, "").trim();
    if (!clean) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(clean);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON-RPC payload" } })}\n`,
      );
      return;
    }
    const id =
      parsed && typeof parsed === "object" && "id" in parsed
        ? ((parsed as { id?: number | string | null }).id ?? null)
        : null;
    try {
      const reply = handleRpc(parsed as never, getWiki);
      if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
    } catch (error) {
      const safeMsg = redactSensitiveText(error instanceof Error ? error.message : String(error));
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message: safeMsg } })}\n`,
      );
    }
  });
}

function main(): void {
  const distDir = resolveDistDir();
  const dataDir = join(distDir, "data");
  const skillsDir = join(distDir, "skills");
  const args = process.argv.slice(2);
  const first = args[0];

  if (first === "--help" || first === "-h") {
    printHelp(dataDir);
    return;
  }
  if (first === "--version" || first === "-v") {
    console.log(PACKAGE_VERSION);
    return;
  }
  if (first === "skills") {
    const code = runSkillsCli(args.slice(1), skillsDir);
    if (code !== 0) process.exit(code);
    return;
  }
  if (first === undefined || first === "serve") {
    startStdioMcpServer(dataDir);
    return;
  }

  console.error(`Unknown command: ${first}`);
  printHelp(dataDir);
  process.exit(2);
}

main();
