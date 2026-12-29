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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { summarizeTrace } from "../../packages/mcp/src/summarize-trace";
import { parseTraceSummary } from "../../src/sim/pareto/a3/traceSummary";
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
            version: "v0.34.0",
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
    expect(Object.keys(wbMixed.ascendSupportByVersion)).toEqual(["v0.34.0", "main"]);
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

  function cli(args: string[], input = "") {
    return spawnSync(process.execPath, [sharedIsolatedCli, ...args], {
      input,
      encoding: "utf8",
      cwd: sharedIsolatedDir,
    });
  }

  it("streams wrapped traces across token boundaries without exporting raw args or metadata", async () => {
    const trace = JSON.stringify({
      metadata: { traceEvents: [], host: "private" },
      traceEvents: [
        {
          ph: "X",
          cat: "kernel",
          name: 'Op"中',
          dur: 1.25,
          args: { nested: [{ name: "private", dur: 555 }] },
        },
        { ph: "M", name: "private", dur: 100 },
        { ph: "X", cat: "cpu_op", name: "cpu", dur: 999 },
        { ph: "X", cat: "AscendCL", name: "aclrtSynchronizeStream", dur: 888 },
        { ph: "X", cat: "cann", name: "cann_host_dispatch", dur: 777 },
        { ph: "X", name: "Other", dur: "2.0" },
        { ph: "X", name: 'Op"中', dur: 2.5 },
      ],
      other: [1, null, true],
    });
    async function* chunks() {
      yield* trace;
    }
    const output = await summarizeTrace(chunks());
    const proc = cli(["summarize-trace", "--stdin"], trace);
    expect(proc.status, proc.stderr).toBe(0);
    expect(proc.stdout.trim()).toBe(output);
    expect(output).not.toContain("private");
    expect(parseTraceSummary(output).topKernels).toEqual([
      { name: 'Op"中', count: 2, totalUs: 3.75 },
      { name: "Other", count: 1, totalUs: 2 },
    ]);
  });

  it("condenses a multi-MiB array from a file and bounds escaped UTF-8 output including newline", () => {
    const raw = JSON.stringify(
      Array.from({ length: 6000 }, (_, i) => ({ ph: "X", name: `${"算".repeat(310)}-${i}`, dur: i })),
    );
    expect(Buffer.byteLength(raw)).toBeGreaterThan(5 * 1024 * 1024);
    const path = join(sharedIsolatedDir, "profile.json");
    writeFileSync(path, raw);
    const proc = cli(["summarize-trace", path]);
    expect(proc.status, proc.stderr).toBe(0);
    expect(Buffer.byteLength(proc.stdout)).toBeLessThan(500000);
    const result = parseTraceSummary(proc.stdout);
    expect(result.topKernels[0]?.totalUs).toBe(5999);
    expect(result.omittedKernels).toBeGreaterThan(0);
    expect(result.omittedKernels + result.topKernels.length).toBe(6000);
  });

  it("fails closed on incomplete, malformed and empty input", async () => {
    for (const raw of [
      '[{"name":"x","dur":1}',
      '[{"name":"x","dur":1},]',
      "[]",
      '{"traceEvents":{}}',
      '[{"name":"x","dur":-2}]',
      '[{"name":"x","dur":1}]{}',
    ]) {
      async function* chunks() {
        yield raw;
      }
      await expect(summarizeTrace(chunks())).rejects.toThrow();
    }
    const result = cli(["summarize-trace", "--stdin"], "[");
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe("");

    // Malformed non-primitive ph values (array/object) must be ignored rather than treated as omitted ph="X"
    const malformedPhTrace = JSON.stringify([
      { name: "bad-arr", ph: [], dur: 543 },
      { name: "bad-obj", ph: {}, dur: 500 },
      { name: "real-kernel", ph: "X", dur: 12.5 },
    ]);
    const phRes = cli(["summarize-trace", "--stdin"], malformedPhTrace);
    expect(phRes.status, phRes.stderr).toBe(0);
    expect(parseTraceSummary(phRes.stdout).topKernels).toEqual([
      { name: "real-kernel", count: 1, totalUs: 12.5 },
    ]);
  });

  it("runs doctor on stdin, retaining version, blockers and redaction", () => {
    const args = ["doctor", "--stdin", "--json"];
    const result = cli(args, "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 0 --api-key hide-this-value");
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain("hide-this-value");
    const report = JSON.parse(result.stdout);
    expect(report.versionProvenance.effectiveVersion).toBe("v0.34.0");
    expect(report.keyMetrics.hasBlockers).toBe(true);
    expect(report.findings).toContainEqual(expect.objectContaining({ id: "parse-invalid-range" }));
    const empty = cli(args, " ");
    expect(empty.status).not.toBe(0);
    expect(JSON.parse(empty.stdout).error).toMatch(/stdin/);

    // Shell script containing comments + export + multiline continuation passes, while multiple commands fail closed
    const singleWithExport = cli(
      args,
      "# launch script\nexport ASCEND_RT_VISIBLE_DEVICES=0,1\nvllm serve Qwen/Qwen3-8B \\\n  --tensor-parallel-size 2\n",
    );
    expect(singleWithExport.status, singleWithExport.stderr).toBe(0);

    // Multiline single/double-quoted JSON flags (--additional-config / --kv-transfer-config) succeed without false multi-command rejection
    const multilineQuotedJson = cli(
      args,
      [
        "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2 --additional-config '{",
        '  "ascend_compilation_config": {',
        '    "enable_npugraph_ex": true,',
        '    "enable_static_kernel": true',
        "  }",
        "}'",
      ].join("\n"),
    );
    expect(multilineQuotedJson.status, multilineQuotedJson.stderr).toBe(0);
    expect(JSON.parse(multilineQuotedJson.stdout).keyMetrics.hasBlockers).toBe(false);

    // Shell redirections (>server.log 2>&1, &>server.log) succeed as a single command
    const withRedirs = cli(args, "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2 >server.log 2>&1");
    expect(withRedirs.status, withRedirs.stderr).toBe(0);

    // Unquoted multi-command operators (newline, &&, ||, ;, |, background &) and command substitutions ($(), ``) MUST be rejected
    for (const badMulti of [
      "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2\nvllm serve Qwen/Qwen3-32B --tensor-parallel-size 4\n",
      "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2 && echo pwn",
      "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2 ; vllm serve Qwen/Qwen3-8B",
      "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2 || true",
      "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2 | cat",
      "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2 & vllm serve Qwen/Qwen3-8B",
      'vllm serve Qwen/Qwen3-8B --served-model-name "$(vllm serve Qwen/Qwen3-32B)"',
      'vllm serve Qwen/Qwen3-8B --served-model-name "`vllm serve Qwen/Qwen3-32B`"',
    ]) {
      const multiCmd = cli(args, badMulti);
      expect(multiCmd.status).not.toBe(0);
      expect(JSON.parse(multiCmd.stdout).error).toBeTruthy();
    }
  });

  it("supports find & read CLI wrappers, prepack bundle integrity guard, C8_MXFP/non-A5 lint blockers, PD --limit-mm-per-prompt, and weightRevision binding", async () => {
    // 1. Convenience CLI wrappers: `find <query>` and `read <id>`
    const findJson = cli(["find", "PagedAttention", "--limit", "3", "--json"]);
    expect(findJson.status, findJson.stderr).toBe(0);
    const hits = JSON.parse(findJson.stdout) as Array<{ id: string }>;
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThanOrEqual(3);

    const findHuman = cli(["find", "block-table", "--limit", "2"]);
    expect(findHuman.status, findHuman.stderr).toBe(0);
    expect(findHuman.stdout).toContain("block-table");

    const readMd = cli(["read", "block-table"]);
    expect(readMd.status, readMd.stderr).toBe(0);
    expect(readMd.stdout).toContain("id: block-table");

    const readJson = cli(["read", "block-table", "--json"]);
    expect(readJson.status, readJson.stderr).toBe(0);
    expect(JSON.parse(readJson.stdout).id).toBe("block-table");

    const readMissing = cli(["read", "non-existent-wiki-page-xyz"]);
    expect(readMissing.status).not.toBe(0);

    // 2. Package description & prepack integrity verification (64 shards, versions.json, skills, matching revisions)
    const mcpPkg = JSON.parse(readFileSync(join(REPO_ROOT, "packages", "mcp", "package.json"), "utf8")) as {
      description: string;
      scripts?: { prepack?: string };
    };
    expect(mcpPkg.description).toContain("18-model");
    expect(mcpPkg.description).not.toContain("43-model");

    const prepackScript = join(REPO_ROOT, "packages", "mcp", "scripts", "prepack.mjs");
    const okVerify = spawnSync(
      process.execPath,
      [prepackScript, "--verify-only", "--dist-dir", sharedIsolatedDir],
      { cwd: sharedIsolatedDir, encoding: "utf8" },
    );
    expect(okVerify.status, okVerify.stderr).toBe(0);

    // Tampered copy: missing shard or mismatched revision fails prepack verification closed
    const tamperedDir = mkdtempSync(join(tmpdir(), "infra-lab-mcp-tampered-"));
    tempDirs.push(tamperedDir);
    cpSync(sharedIsolatedDir, tamperedDir, { recursive: true });
    rmSync(join(tamperedDir, "data", "search", "shards", "3f.json"));
    const missingShardRes = spawnSync(
      process.execPath,
      [prepackScript, "--verify-only", "--dist-dir", tamperedDir],
      { cwd: tamperedDir, encoding: "utf8" },
    );
    expect(missingShardRes.status).not.toBe(0);
    expect(missingShardRes.stderr).toContain("3f.json");

    cpSync(
      join(sharedIsolatedDir, "data", "search", "shards", "3f.json"),
      join(tamperedDir, "data", "search", "shards", "3f.json"),
    );
    const tier0Path = join(tamperedDir, "data", "search", "tier0.json");
    const tier0Doc = JSON.parse(readFileSync(tier0Path, "utf8")) as { revision: string };
    tier0Doc.revision = "deadbeef00";
    writeFileSync(tier0Path, JSON.stringify(tier0Doc));
    const mismatchRevRes = spawnSync(
      process.execPath,
      [prepackScript, "--verify-only", "--dist-dir", tamperedDir],
      { cwd: tamperedDir, encoding: "utf8" },
    );
    expect(mismatchRevRes.status).not.toBe(0);
    expect(mismatchRevRes.stderr).toMatch(/revision hash mismatch/i);

    // 3. Standalone MCP RPC: C8_MXFP + PCP/DCP & non-A5 mxfp8/mxfp4 blockers, multimodal PD --limit-mm-per-prompt, and weightRevision checkpoint binding
    const modelslimDoc = JSON.parse(
      readFileSync(join(sharedIsolatedDir, "presets", "modelslim.json"), "utf8"),
    ) as Array<{ model: string; revision: string }>;
    const glmCheckpoints = modelslimDoc.filter((c) => c.model === "glm-5-3-flash");
    const sampleCheckpoint = glmCheckpoints[1] ?? glmCheckpoints[0] ?? modelslimDoc[0]!;

    const rpcReqs = [
      JSON.stringify({
        jsonrpc: "2.0",
        id: 101,
        method: "tools/call",
        params: {
          name: "ascend_lint_serve_cmd",
          arguments: {
            command:
              "vllm serve Qwen/Qwen3-32B --tensor-parallel-size 4 --prefill-context-parallel-size 2 --kv-cache-dtype mxfp8 --block-size 512",
            hardwareFamily: "A5",
            version: "v0.34.0",
          },
        },
      }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 102,
        method: "tools/call",
        params: {
          name: "ascend_lint_serve_cmd",
          arguments: {
            command: "vllm serve /models/Qwen3-8B-MXFP4 --kv-cache-dtype mxfp8 --block-size 512",
            hardwareFamily: "A3",
            version: "v0.34.0",
          },
        },
      }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 103,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "qwen3.5-397b-a17b",
            cardId: "a3-die64g",
            topology: "pd",
            version: "v0.34.0",
            weightPrecision: "w8a8_dynamic",
            tpSize: 8,
            decodeTpSize: 8,
            enableEp: true,
            prefillInstances: 1,
            decodeInstances: 1,
            gpuMemoryUtilization: 0.9,
            maxModelLen: 8192,
          },
        },
      }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 104,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: sampleCheckpoint.model,
            weightRevision: sampleCheckpoint.revision,
            cardId: "a3-die64g",
            topology: "mixed",
            version: "v0.34.0",
            tpSize: 4,
            enableEp: true,
            gpuMemoryUtilization: 0.9,
            maxModelLen: 8192,
          },
        },
      }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 105,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: {
              model_type: "qwen3",
              hidden_size: 4096,
              intermediate_size: 12288,
              num_hidden_layers: 36,
              num_attention_heads: 32,
              num_key_value_heads: 8,
              head_dim: 128,
              vocab_size: 151936,
              max_position_embeddings: 32768,
              torch_dtype: "bfloat16",
            },
            weightRevision: "0000000000000000000000000000000000000000",
            cardId: "a2-64g",
            topology: "mixed",
            version: "v0.34.0",
            weightPrecision: "w8a8_dynamic",
            tpSize: 1,
          },
        },
      }),
    ];
    const { exitCode, replies } = await runIsolatedStdioRpc(sharedIsolatedCli, sharedIsolatedDir, rpcReqs);
    expect(exitCode).toBe(0);

    const parseReply = (idx: number) =>
      JSON.parse((replies[idx]!.result as { content: Array<{ text: string }> }).content[0]!.text) as Record<
        string,
        unknown
      >;

    const c8CpReport = parseReply(0) as {
      keyMetrics: { hasBlockers: boolean };
      findings: Array<{ id: string }>;
    };
    expect(c8CpReport.keyMetrics.hasBlockers).toBe(true);
    expect(c8CpReport.findings.some((f) => f.id === "d3-c8-mxfp-cp-pd-constraints")).toBe(true);

    const nonA5Report = parseReply(1) as {
      keyMetrics: { hasBlockers: boolean };
      findings: Array<{ id: string }>;
    };
    expect(nonA5Report.keyMetrics.hasBlockers).toBe(true);
    expect(nonA5Report.findings.some((f) => f.id === "d3-non-a5-microblock-format-unsupported")).toBe(true);

    const mmPdReport = parseReply(2) as {
      cliAndExport: { cliCommands: { prefill?: string; decode?: string } };
    };
    expect(mmPdReport.cliAndExport.cliCommands.prefill).toContain(
      `--limit-mm-per-prompt '{"image":0,"video":0}'`,
    );
    expect(mmPdReport.cliAndExport.cliCommands.decode).toContain(
      `--limit-mm-per-prompt '{"image":0,"video":0}'`,
    );

    const boundRevReport = parseReply(3) as {
      model: { weightRevision: string | null; quantSource: string };
    };
    expect(boundRevReport.model.weightRevision).toBe(sampleCheckpoint.revision);
    expect(boundRevReport.model.quantSource).not.toBe("uniform-estimate");

    // Custom HF config.json + unbound weightRevision surfaces unbound-checkpoint warning and blocks deploy-pack export
    const customUnboundRevReport = parseReply(4) as {
      cliAndExport: { canExportDeployPack: boolean; exportBlockers: string[] };
      findings: Array<{ title: string }>;
    };
    expect(customUnboundRevReport.cliAndExport.canExportDeployPack).toBe(false);
    expect(customUnboundRevReport.findings.some((f) => f.title.includes("000000000000"))).toBe(true);
  });

  it("compares verified parameter and behavior slices without a checkout", () => {
    const result = cli(["compare-versions", "--json"]);
    expect(result.status).toBe(0);
    const diff = JSON.parse(result.stdout);
    expect(diff).toMatchObject({ from: "v0.34.0", to: "main" });
    expect(diff.pages[0].rows[0].baseline).toContain("pp_size + 1");
    expect(diff.pages[0].rows[0].main).toContain("async_scheduling_depth");
    expect(diff.pages[0].sources.join(" ")).toMatch(/62d4bc3c.*65ada0c4/);
    expect(diff.pages[1].rows[1].main).toContain("容错");
    expect(diff.pages[2].verified).toEqual(["releases/v0.34.0"]);
    expect(diff.pages[2].rows[0].main).toContain("已删除");
    expect(cli(["compare-versions", "--page", "tensor-parallel"]).stdout).toMatch(
      /v0.34.0 → main[\s\S]*tensor-parallel.yaml/,
    );
    expect(cli(["compare-versions", "--page", "ascend-910b3-measured-baseline"]).status).not.toBe(0);
  });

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
