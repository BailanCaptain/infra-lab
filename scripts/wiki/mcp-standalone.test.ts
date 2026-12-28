import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildMcpPackage } from "../build-mcp-package";

const REPO_ROOT = resolve(process.cwd());
const MCP_DIST_DIR = join(REPO_ROOT, "packages", "mcp", "dist");

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function runIsolatedStdioRpc(
  cliPath: string,
  cwd: string,
  requests: readonly string[],
): Promise<{ exitCode: number | null; stderr: string; replies: Record<string, unknown>[] }> {
  const child = spawn(process.execPath, [cliPath], {
    cwd,
    env: { ...process.env, NODE_OPTIONS: "" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => stdoutChunks.push(chunk));
  child.stderr.on("data", (chunk: string) => stderrChunks.push(chunk));
  child.stdin.end(`${requests.join("\n")}\n`);

  const exitCode = await new Promise<number | null>((resolveExit) => {
    child.on("close", resolveExit);
  });
  const lines = stdoutChunks
    .join("")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { exitCode, stderr: stderrChunks.join(""), replies: lines };
}

describe("Standalone zero-clone @infra-lab/mcp package (isolated out-of-repo execution)", () => {
  let sharedIsolatedDir = "";
  let sharedIsolatedCli = "";

  beforeAll(async () => {
    // Always build fresh dist/ before testing so snapshot, tiered search, skills, and bundle match HEAD.
    await buildMcpPackage(REPO_ROOT);
    sharedIsolatedDir = mkdtempSync(join(tmpdir(), "infra-lab-mcp-isolated-"));
    cpSync(MCP_DIST_DIR, sharedIsolatedDir, { recursive: true });
    sharedIsolatedCli = join(sharedIsolatedDir, "cli.mjs");
  }, 60_000);

  afterAll(() => {
    if (sharedIsolatedDir) rmSync(sharedIsolatedDir, { recursive: true, force: true });
  });

  it("runs cli.mjs from an isolated temp directory with zero repo files and zero node_modules across all 7 tools", async () => {
    const isolatedDir = sharedIsolatedDir;
    const isolatedCli = sharedIsolatedCli;
    expect(existsSync(isolatedCli)).toBe(true);
    expect(existsSync(join(isolatedDir, "node_modules"))).toBe(false);
    expect(existsSync(join(isolatedDir, "wiki"))).toBe(false);

    const requests = [
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18" },
      }),
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "wiki_search", arguments: { query: "PagedAttention block table", limit: 5 } },
      }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "wiki_get_page", arguments: { id: "block-table" } },
      }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "wiki_neighbors", arguments: { id: "block-table" } },
      }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "ascend_lint_serve_cmd",
          arguments: {
            command: "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2",
            hardwareFamily: "A2",
            version: "v0.30.0",
          },
        },
      }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "ascend_plan_deploy",
          arguments: {
            model: "qwen3.5-397b-a17b",
            cardId: "a3-die64g",
            tpSize: 8,
            weightPrecision: "w8a8_dynamic",
            enableEp: true,
          },
        },
      }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 8,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "qwen3.5-397b-a17b",
            cardId: "a3-die64g",
            topology: "mixed",
            version: "v0.34.0",
            weightPrecision: "w8a8_dynamic",
            tpSize: 8,
            enableEp: true,
            gpuMemoryUtilization: 0.9,
            maxModelLen: 16384,
          },
        },
      }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "qwen3-30b-a3b",
            cardId: "a3-die64g",
            topology: "pd",
            version: "v0.34.0",
            weightPrecision: "w8a8_dynamic",
            tpSize: 4,
            enableEp: true,
            prefillInstances: 1,
            decodeInstances: 1,
            decodeTpSize: 4,
            gpuMemoryUtilization: 0.9,
            maxModelLen: 8192,
          },
        },
      }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "ascend_reconcile_startup_log",
          arguments: {
            model: "qwen3-8b",
            cardId: "a2-64g",
            tpSize: 1,
            logText: [
              "INFO [Rank 0] Model loading took 15.29 GiB and 10.1 seconds",
              "INFO [Rank 0] Available KV cache memory: 36.20 GiB",
            ].join("\n"),
          },
        },
      }),
    ];

    const { exitCode, stderr, replies } = await runIsolatedStdioRpc(isolatedCli, isolatedDir, requests);
    expect(exitCode, `stderr: ${stderr}`).toBe(0);
    expect(stderr).toBe("");
    expect(replies).toHaveLength(requests.length);

    // 1. initialize
    expect(replies[0]).toMatchObject({
      id: 1,
      result: {
        protocolVersion: "2025-06-18",
        serverInfo: { name: "infra-lab" },
        capabilities: { tools: {} },
      },
    });
    const initInstr = String((replies[0]?.result as { instructions?: string })?.instructions ?? "");
    expect(initInstr).toContain("ascend_evaluate_workbench");
    expect(initInstr).toContain("18");

    // 2. tools/list: 7 read-only tools + all 18 catalog models in schema
    const tools = (
      replies[1]!.result as {
        tools: Array<{
          name: string;
          inputSchema: { properties: Record<string, { oneOf?: Array<{ enum?: string[] }> }> };
        }>;
      }
    ).tools;
    expect(tools.map((t) => t.name)).toEqual([
      "wiki_search",
      "wiki_get_page",
      "wiki_neighbors",
      "ascend_plan_deploy",
      "ascend_lint_serve_cmd",
      "ascend_reconcile_startup_log",
      "ascend_evaluate_workbench",
    ]);
    const deployModelEnum =
      tools.find((t) => t.name === "ascend_plan_deploy")?.inputSchema.properties.model?.oneOf?.[0]?.enum ??
      [];
    expect(deployModelEnum).toHaveLength(18);
    expect(deployModelEnum).toContain("qwen3.5-397b-a17b");
    expect(deployModelEnum).toContain("deepseek-v3.2");
    expect(deployModelEnum).toContain("kimi-k3.1-pro");
    expect(deployModelEnum).toContain("glm-5.4");
    expect(deployModelEnum).toContain("hy4-flash");

    const getResultContent = (idx: number) =>
      replies[idx]?.result as { isError: boolean; content: Array<{ type: string; text: string }> };

    // 3. wiki_search: English query works + returns asciiAliases and enSummary
    const searchRes = getResultContent(2);
    expect(searchRes.isError).toBe(false);
    const searchHits = JSON.parse(searchRes.content[0]!.text) as Array<{
      id: string;
      asciiAliases: string[];
      enSummary: string;
    }>;
    expect(searchHits.length).toBeGreaterThan(0);
    expect(searchHits.some((h) => h.id === "block-table" || h.id === "paged-attention")).toBe(true);
    expect(Array.isArray(searchHits[0]?.asciiAliases)).toBe(true);
    expect(searchHits[0]!.asciiAliases.length).toBeGreaterThan(0);
    expect(searchHits[0]!.enSummary).toMatch(/^\[[^\]]+\]/);

    // 4. wiki_get_page: content[0] raw Markdown + content[1] English metadata JSON
    const pageRes = getResultContent(3);
    expect(pageRes.isError).toBe(false);
    expect(pageRes.content[0]!.text).toContain("id: block-table");
    expect(pageRes.content[0]!.text).toContain("sources:");
    const pageMeta = JSON.parse(pageRes.content[1]!.text) as {
      id: string;
      asciiAliases: string[];
      enSummary: string;
    };
    expect(pageMeta.id).toBe("block-table");
    expect(pageMeta.asciiAliases.length).toBeGreaterThan(0);
    expect(pageMeta.enSummary).toContain("block");

    // 5. wiki_neighbors
    const neighborsRes = getResultContent(4);
    expect(neighborsRes.isError).toBe(false);
    expect(JSON.parse(neighborsRes.content[0]!.text).length).toBeGreaterThan(0);

    // 6. ascend_lint_serve_cmd
    const lintRes = getResultContent(5);
    expect(lintRes.isError).toBe(false);
    expect(JSON.parse(lintRes.content[0]!.text).keyMetrics.scope).toBe("single");

    // 7. ascend_plan_deploy (non-legacy catalog model)
    const deployRes = getResultContent(6);
    expect(deployRes.isError).toBe(false);
    const deployPayload = JSON.parse(deployRes.content[0]!.text);
    expect(deployPayload.keyMetrics.modelId).toBe("qwen3.5-397b-a17b");
    expect(deployPayload.stages).toHaveLength(7);

    // 8. ascend_evaluate_workbench (mixed)
    const wbMixedRes = getResultContent(7);
    expect(wbMixedRes.isError).toBe(false);
    const wbMixed = JSON.parse(wbMixedRes.content[0]!.text);
    expect(wbMixed.effectiveVersion).toBe("v0.34.0");
    expect(wbMixed.model.id).toBe("qwen3.5-397b-a17b");
    expect(wbMixed.perRankHbmLedger.primary.ranks).toHaveLength(8);
    expect(wbMixed.perRankHbmLedger.primaryStageBreakdownGiB.weightsGiB).toBeGreaterThan(0);
    expect(Object.keys(wbMixed.ascendSupportByVersion)).toEqual(["v0.30.0", "v0.32.0rc", "v0.34.0", "main"]);
    expect(typeof wbMixed.simulationEligibility.canBoot).toBe("boolean");
    expect(typeof wbMixed.simulationEligibility.canSimulateLive).toBe("boolean");
    expect(typeof wbMixed.cliAndExport.canExportDeployPack).toBe("boolean");
    expect(Array.isArray(wbMixed.cliAndExport.exportBlockers)).toBe(true);

    // 9. ascend_evaluate_workbench (pd)
    const wbPdRes = getResultContent(8);
    expect(wbPdRes.isError).toBe(false);
    const wbPd = JSON.parse(wbPdRes.content[0]!.text);
    expect(wbPd.effectiveConfig.topology).toBe("pd");
    expect(wbPd.perRankHbmLedger.decode.ranks).toHaveLength(4);
    expect(wbPd.ascendSupportByVersion["v0.34.0"].decode).toBeDefined();
    expect(wbPd.cliAndExport.cliCommands.prefill).toContain("kv_producer");
    expect(wbPd.cliAndExport.cliCommands.decode).toContain("kv_consumer");

    // 10. ascend_reconcile_startup_log (all 7/7 tools exercised in isolated temp dir)
    const reconRes = getResultContent(9);
    expect(reconRes.isError).toBe(false);
    const recon = JSON.parse(reconRes.content[0]!.text);
    expect(recon.items).toHaveLength(6);

    // 11. dist/ asset purity (zero website binaries copied from public/) + prepack guard
    const walkFiles = (dir: string, out: string[] = []): string[] => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) walkFiles(full, out);
        else out.push(full.slice(dir.length + 1).replace(/\\/g, "/"));
      }
      return out;
    };
    const allDistFiles = walkFiles(MCP_DIST_DIR);
    expect(allDistFiles.some((f) => /\.(?:glb|wasm|webp|png|woff2)$/i.test(f))).toBe(false);
    expect(existsSync(join(MCP_DIST_DIR, "experiences"))).toBe(false);
    const mcpPkg = JSON.parse(readFileSync(join(REPO_ROOT, "packages", "mcp", "package.json"), "utf8")) as {
      scripts?: { prepack?: string };
    };
    expect(mcpPkg.scripts?.prepack).toContain("dist/cli.mjs");
  }, 30_000);

  it("refuses symlink escape when installing portable skills via --dir", () => {
    const installBase = mkdtempSync(join(tmpdir(), "infra-lab-mcp-sym-base-"));
    const outsideDir = mkdtempSync(join(tmpdir(), "infra-lab-mcp-sym-outside-"));
    tempDirs.push(installBase, outsideDir);
    const isolatedDir = sharedIsolatedDir;
    const isolatedCli = sharedIsolatedCli;

    mkdirSync(join(installBase, ".claude"), { recursive: true });
    symlinkSync(
      outsideDir,
      join(installBase, ".claude", "skills"),
      process.platform === "win32" ? "junction" : "dir",
    );

    const res = spawnSync(
      process.execPath,
      [isolatedCli, "skills", "install", "--target", "claude", "--dir", installBase],
      { cwd: isolatedDir, encoding: "utf8" },
    );
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/symlink|escapes/i);
    expect(existsSync(join(outsideDir, "llm-wiki"))).toBe(false);
  });

  it("installs portable skills cleanly from the isolated bundle for claude, codex, and cursor", () => {
    const installBase = mkdtempSync(join(tmpdir(), "infra-lab-mcp-skills-dst-"));
    tempDirs.push(installBase);
    const isolatedDir = sharedIsolatedDir;
    const isolatedCli = sharedIsolatedCli;

    for (const [target, relRoot] of [
      ["claude", ".claude/skills"],
      ["codex", ".agents/skills"],
      ["cursor", ".cursor/skills"],
    ] as const) {
      const res = spawnSync(
        process.execPath,
        [isolatedCli, "skills", "install", "--target", target, "--dir", installBase, "--json"],
        { cwd: isolatedDir, encoding: "utf8" },
      );
      expect(res.status, res.stderr).toBe(0);
      const parsed = JSON.parse(res.stdout) as { target: string; installed: string[]; mcpConfigHint: string };
      expect(parsed.target).toBe(target);
      expect(parsed.installed).toHaveLength(2);
      expect(parsed.mcpConfigHint).toContain("@infra-lab/mcp");

      const llmWikiSkill = readFileSync(join(installBase, relRoot, "llm-wiki", "SKILL.md"), "utf8");
      const traceSkill = readFileSync(join(installBase, relRoot, "vllm-error-trace", "SKILL.md"), "utf8");
      expect(llmWikiSkill).toContain("npx -y @infra-lab/mcp");
      expect(llmWikiSkill).toContain("ascend_evaluate_workbench");
      expect(llmWikiSkill).not.toContain("../../../wiki/AGENTS-GUIDE.md");
      expect(traceSkill).toContain("npx -y @infra-lab/mcp");
      expect(existsSync(join(installBase, relRoot, "vllm-error-trace", "references", "evidence.md"))).toBe(
        true,
      );
    }
  });
});
