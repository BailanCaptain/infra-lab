import { createReadStream, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { redactSensitiveText, TOOL_EVIDENCE_LIMITS } from "../../../server/tool-evidence";
import { normalizeShellContinuations } from "../../../src/sim/doctor/cliParser";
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
      "  infra-lab-mcp find <query> [--limit <1..50>] [--json]       Search bundled source-pinned wiki",
      "  infra-lab-mcp read <id> [--json]                            Read a bundled wiki page by ID",
      "  infra-lab-mcp summarize-trace <file|--stdin>                Stream profiler JSON to compact JSON on stdout",
      "  infra-lab-mcp doctor --stdin --json                         Diagnose a vllm serve command",
      "  infra-lab-mcp compare-versions [--page <id>] [--json]       Compare v0.34.0 and main",
      "  infra-lab-mcp skills list                                   List bundled portable agent skills",
      "  infra-lab-mcp skills install --target <claude|codex|cursor> [--dir <path>] [--force] [--json]",
      "  infra-lab-mcp --version | --help                            Show version or usage",
    ].join("\n"),
  );
}

interface QuotedAwareToken {
  readonly text: string;
  readonly quoted: boolean;
}

/**
 * Quote-aware shell statement & token validator for `doctor --stdin --json`.
 * Preserves newlines inside single- or double-quoted JSON arguments while rejecting
 * shell pipelines and multi-command control operators (`&&`, `||`, `;`, `|`, `&`).
 */
export function validateSingleDoctorStdinCommand(rawCommand: string): void {
  const normalized = normalizeShellContinuations(rawCommand);
  const statements: QuotedAwareToken[][] = [];
  let curStmt: QuotedAwareToken[] = [];
  let curWord = "";
  let wordStarted = false;
  let wordQuoted = false;
  let quote: "'" | '"' | null = null;
  let i = 0;

  const flushWord = (): void => {
    if (wordStarted) {
      curStmt.push({ text: curWord, quoted: wordQuoted });
      curWord = "";
      wordStarted = false;
      wordQuoted = false;
    }
  };

  const flushStmt = (): void => {
    flushWord();
    if (curStmt.length > 0) {
      statements.push(curStmt);
      curStmt = [];
    }
  };

  while (i < normalized.length) {
    const ch = normalized[i] ?? "";
    const next = normalized[i + 1] ?? "";

    if (quote === "'") {
      curWord += ch;
      if (ch === "'") quote = null;
      i += 1;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < normalized.length) {
        curWord += ch + next;
        i += 2;
        continue;
      }
      if (ch === "`" || (ch === "$" && next === "(")) {
        throw new Error(
          "Shell command substitution ($() or backticks) is not supported on doctor --stdin; supply a single plain startup command.",
        );
      }
      curWord += ch;
      if (ch === '"') quote = null;
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      wordStarted = true;
      wordQuoted = true;
      curWord += ch;
      i += 1;
      continue;
    }

    if (ch === "\\" && i + 1 < normalized.length) {
      wordStarted = true;
      curWord += ch + next;
      i += 2;
      continue;
    }

    if (ch === "`" || (ch === "$" && next === "(")) {
      throw new Error(
        "Shell command substitution ($() or backticks) is not supported on doctor --stdin; supply a single plain startup command.",
      );
    }

    if (ch === "#" && !wordStarted) {
      while (i < normalized.length && normalized[i] !== "\n") i += 1;
      continue;
    }

    if (ch === "\n") {
      flushStmt();
      i += 1;
      continue;
    }

    if (/\s/.test(ch)) {
      flushWord();
      i += 1;
      continue;
    }

    if (ch === ";" || ch === "|") {
      throw new Error("Multiple startup commands on one line are not supported; supply a single command.");
    }

    if (ch === "&") {
      if (next === "&") {
        throw new Error("Multiple startup commands on one line are not supported; supply a single command.");
      }
      const isFdDupRedir =
        (curWord.endsWith(">") || curWord.endsWith("<")) &&
        /^(?:\d+|-)(?:$|[\s;|&<>])/.test(normalized.slice(i + 1));
      const isCombinedOutErrRedir = !wordStarted && next === ">";
      if (!isFdDupRedir && !isCombinedOutErrRedir) {
        throw new Error("Multiple startup commands on one line are not supported; supply a single command.");
      }
    }

    wordStarted = true;
    curWord += ch;
    i += 1;
  }

  flushStmt();

  const envAssignRe = /^[A-Za-z_][A-Za-z0-9_]*=/;
  const isEnvOnlyStatement = (tokens: readonly QuotedAwareToken[]): boolean => {
    if (tokens.length === 0) return true;
    let idx = 0;
    if (!tokens[0]!.quoted && tokens[0]!.text === "export") {
      idx = 1;
      if (idx >= tokens.length) return false;
    }
    for (; idx < tokens.length; idx += 1) {
      const tok = tokens[idx]!;
      if (!tok.quoted && tok.text === "export") continue;
      if (!envAssignRe.test(tok.text)) return false;
    }
    return true;
  };

  const execStatements = statements.filter((stmt) => !isEnvOnlyStatement(stmt));
  if (execStatements.length !== 1) {
    throw new Error("Expected exactly one executable vllm serve or api_server startup command on stdin.");
  }

  const execTokens = execStatements[0]!;
  let headIdx = 0;
  if (!execTokens[0]?.quoted && execTokens[0]?.text === "env") {
    headIdx = 1;
  }
  while (headIdx < execTokens.length && envAssignRe.test(execTokens[headIdx]!.text)) {
    headIdx += 1;
  }

  const head0 = execTokens[headIdx];
  const head1 = execTokens[headIdx + 1];
  const head2 = execTokens[headIdx + 2];
  const isVllmServeHead =
    head0 !== undefined &&
    !head0.quoted &&
    /(?:^|\/)vllm$/.test(head0.text) &&
    head1 !== undefined &&
    !head1.quoted &&
    head1.text === "serve";
  const isPythonApiServerHead =
    head0 !== undefined &&
    !head0.quoted &&
    /(?:^|\/)python3?(?:\.\d+)?$/.test(head0.text) &&
    head1 !== undefined &&
    !head1.quoted &&
    head1.text === "-m" &&
    head2 !== undefined &&
    !head2.quoted &&
    /^vllm\.entrypoints\.(?:openai\.)?api_server$/.test(head2.text);

  if (!isVllmServeHead && !isPythonApiServerHead) {
    throw new Error("Expected exactly one executable vllm serve or api_server startup command on stdin.");
  }

  const tailStart = isVllmServeHead ? headIdx + 2 : headIdx + 3;
  for (let k = tailStart; k < execTokens.length; k += 1) {
    const t0 = execTokens[k]!;
    if (t0.quoted) continue;
    const t1 = execTokens[k + 1];
    if (/(?:^|\/)vllm$/.test(t0.text) && t1 !== undefined && !t1.quoted && t1.text === "serve") {
      throw new Error("Multiple startup commands on one line are not supported; supply a single command.");
    }
    if (/^vllm\.entrypoints\.(?:openai\.)?api_server$/.test(t0.text)) {
      throw new Error("Multiple startup commands on one line are not supported; supply a single command.");
    }
  }
}

function runFindCli(dataDir: string, rawArgs: readonly string[]): void {
  let json = false;
  let limit = 5;
  const queryParts: string[] = [];
  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i]!;
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--limit" || arg.startsWith("--limit=")) {
      const rawVal = arg === "--limit" ? rawArgs[++i] : arg.slice("--limit=".length);
      const parsed = rawVal !== undefined && /^\d+$/.test(rawVal) ? Number.parseInt(rawVal, 10) : Number.NaN;
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
        throw new Error("Usage: find <query> [--limit <1..50>] [--json]");
      }
      limit = parsed;
      continue;
    }
    queryParts.push(arg);
  }
  const query = queryParts.join(" ").trim();
  if (!query) {
    throw new Error("Usage: find <query> [--limit <1..50>] [--json]");
  }
  const hits = createSnapshotAgentWiki(dataDir).search(query, limit);
  if (json) {
    console.log(JSON.stringify(hits));
    return;
  }
  if (hits.length === 0) {
    console.log(`No wiki pages matched "${redactSensitiveText(query)}".`);
    return;
  }
  console.log(
    hits
      .map(
        (h, idx) =>
          `${idx + 1}. ${h.id} — ${h.title} [${h.evidence}]\n   ${h.file}\n   ${h.summary}`,
      )
      .join("\n\n"),
  );
}

function runReadCli(dataDir: string, rawArgs: readonly string[]): void {
  const json = rawArgs.includes("--json");
  const rest = rawArgs.filter((a) => a !== "--json");
  const id = rest[0]?.trim() ?? "";
  if (rest.length !== 1 || !id || id.startsWith("-")) {
    throw new Error("Usage: read <id> [--json]");
  }
  const page = createSnapshotAgentWiki(dataDir).getPage(id);
  if (!page) {
    throw new Error(
      `Page not found for id "${redactSensitiveText(id)}"; search with 'infra-lab-mcp find <query>' first.`,
    );
  }
  if (json) {
    console.log(JSON.stringify(page));
    return;
  }
  console.log(page.text);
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
    validateSingleDoctorStdinCommand(command);
    console.log(JSON.stringify(runSimTool("ascend_lint_serve_cmd", { command })));
    return;
  }
  if (first === "find") {
    runFindCli(dataDir, args.slice(1));
    return;
  }
  if (first === "read") {
    runReadCli(dataDir, args.slice(1));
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
