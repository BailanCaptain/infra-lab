import { createReadStream, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { redactSensitiveText, TOOL_EVIDENCE_LIMITS } from "../../../server/tool-evidence";
import { ascendSupport } from "../../../src/sim/modelspec/support";
import { diagnoseClockSupport } from "../../../src/sim/pareto/a3/clockSupport";
import { buildRoleServeCommand, deployPackTar } from "../../../src/sim/pareto/a3/deployPackTar";
import { evaluateWorkbenchDeployment } from "../../../src/sim/pareto/a3/workbenchTrace";
import { compareVersions } from "./compare-versions";
import { handleRpc, runSimTool, TOOLS } from "./rpc-core";
import { runSkillsCli } from "./skills-cli";
import { type AgentWiki, createSnapshotAgentWiki } from "./snapshot-wiki";
import { summarizeTrace } from "./summarize-trace";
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
      "  infra-lab-mcp summarize-trace <file|--stdin>                Stream profiler JSON to compact JSON on stdout",
      "  infra-lab-mcp doctor --stdin --json                         Diagnose a vllm serve command",
      "  infra-lab-mcp compare-versions [--page <id>] [--json]       Compare v0.34.0 and main",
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

async function main(): Promise<void> {
  const distDir = resolveDistDir();
  const dataDir = join(distDir, "data");
  const skillsDir = join(distDir, "skills");
  const args = process.argv.slice(2);
  const first = args[0];

  if (first === "summarize-trace") {
    const path = args[1];
    if (!path || args.length !== 2) throw new Error("Usage: summarize-trace <file|--stdin>");
    const input = path === "--stdin" || path === "-" ? process.stdin : createReadStream(path);
    console.log(await summarizeTrace(input.setEncoding("utf8")));
    return;
  }
  if (first === "doctor") {
    if (args.length !== 3 || !args.includes("--stdin") || !args.includes("--json"))
      throw new Error("Usage: doctor --stdin --json");
    let command = "";
    for await (const chunk of process.stdin.setEncoding("utf8")) {
      command += chunk;
      if (Buffer.byteLength(command) > TOOL_EVIDENCE_LIMITS.maxCommandChars)
        throw new Error("Startup command exceeds the 8 KiB input limit.");
    }
    const folded = command.replace(/\\\r?\n/g, " ");
    const lines = folded
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#"));
    const envOnlyRe = /^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s;&|]+)(?:\s+(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s;&|]+))*$/;
    const serveHeadRe =
      /^(?:(?:env\s+)?(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s+)*)(?:(?:[^\s;&|]*\/)?vllm\s+serve\b|(?:[^\s;&|]*\/)?python3?(?:\.\d+)?\s+-m\s+vllm\.entrypoints\.(?:openai\.)?api_server\b)/;
    const execLines = lines.filter((line) => !envOnlyRe.test(line));
    if (execLines.length !== 1 || !serveHeadRe.test(execLines[0]!)) {
      throw new Error(
        "Expected exactly one executable vllm serve or api_server startup command on stdin.",
      );
    }
    const allServeMatches = execLines[0]!.match(
      /\b(?:vllm\s+serve\b|vllm\.entrypoints\.(?:openai\.)?api_server\b)/g,
    );
    if (!allServeMatches || allServeMatches.length !== 1) {
      throw new Error("Multiple startup commands on one line are not supported; supply a single command.");
    }
    console.log(JSON.stringify(runSimTool("ascend_lint_serve_cmd", { command })));
    return;
  }
  if (first === "compare-versions") {
    console.log(compareVersions(dataDir, args.slice(1)));
    return;
  }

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

main().catch((error: unknown) => {
  const message = redactSensitiveText(error instanceof Error ? error.message : "Command failed");
  if (process.argv.includes("--json")) console.log(JSON.stringify({ error: message }));
  else console.error(message);
  process.exitCode = 1;
});
