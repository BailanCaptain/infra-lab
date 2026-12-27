/**
 * pnpm wiki:mcp
 *
 * Read-only dual-engine MCP server (stdio): 3 wiki retrieval tools + 4 deterministic Ascend calculators.
 * Claude Code: claude mcp add infra-lab -- pnpm --dir <repo-path> -s wiki:mcp
 * Zero-clone alternative: claude mcp add infra-lab -- npx -y @infra-lab/mcp
 */
import { createInterface } from "node:readline";
import { redactSensitiveText } from "../server/tool-evidence";
import {
  createCachedAgentWikiLoader,
  handleRpc,
  preloadWorkbenchEngine,
  registerRawQueryHook,
} from "./wiki/agent-access";

async function main(): Promise<void> {
  registerRawQueryHook();
  await preloadWorkbenchEngine();

  const getWiki = createCachedAgentWikiLoader(process.cwd());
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

void main();
