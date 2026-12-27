/**
 * pnpm lab <build | check | verify | sync | serve | mcp | status> [--dry-run] [--json]
 *
 * Unified incremental DAG orchestrator over infra-lab's verification, snapshot,
 * build, and MCP tooling. Preserves all legacy `wiki:*` scripts while providing
 * topological dependency ordering, lock-free status telemetry, and timing reports.
 */
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readReaderSnapshot } from "../server/snapshot";
import { executeDag, type LabTaskNode, type LabTaskOutcome } from "./lab/dag";
import { getLastIncrementalCacheStats } from "./lab/incrementalCache";
import { inspectWorkflowLock } from "./wiki/workflow";

export type LabCommand = "build" | "check" | "verify" | "sync" | "serve" | "mcp" | "status" | "help";

export interface ParsedLabArgs {
  readonly command: LabCommand;
  readonly dryRun: boolean;
  readonly json: boolean;
}

const VALID_COMMANDS = new Set<LabCommand>([
  "build",
  "check",
  "verify",
  "sync",
  "serve",
  "mcp",
  "status",
  "help",
]);

export function parseLabCliArgs(argv: readonly string[]): ParsedLabArgs {
  let command: LabCommand = "help";
  let dryRun = false;
  let json = false;
  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "-h" || arg === "--help") {
      command = "help";
    } else if (!arg.startsWith("-") && VALID_COMMANDS.has(arg as LabCommand)) {
      command = arg as LabCommand;
    }
  }
  return { command, dryRun, json };
}

export interface LabSpawnOptions {
  readonly captureOutput?: boolean | undefined;
}

const MAX_CAPTURED_STREAM_CHARS = 4096;

function summarizeCapturedTail(stdoutBuf: string, stderrBuf: string): string | undefined {
  const stderrLines = stderrBuf
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const stdoutLines = stdoutBuf
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const combined = [...stderrLines.slice(-3), ...stdoutLines.slice(-2)];
  if (combined.length === 0) return undefined;
  return combined.join(" | ").slice(0, 400);
}

export function runPnpm(
  root: string,
  scriptArgs: readonly string[],
  options?: LabSpawnOptions,
): Promise<LabTaskOutcome> {
  return new Promise((resolvePromise) => {
    const isWin = process.platform === "win32";
    const cmd = isWin ? process.env.ComSpec || "cmd.exe" : "pnpm";
    const args = isWin ? ["/d", "/s", "/c", "pnpm.cmd", ...scriptArgs] : [...scriptArgs];
    const capture = options?.captureOutput === true;
    const child = spawn(cmd, args, {
      cwd: root,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    let stdoutBuf = "";
    let stderrBuf = "";
    if (capture) {
      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        stdoutBuf = (stdoutBuf + chunk).slice(-MAX_CAPTURED_STREAM_CHARS);
      });
      child.stderr?.on("data", (chunk: string) => {
        stderrBuf = (stderrBuf + chunk).slice(-MAX_CAPTURED_STREAM_CHARS);
      });
    }
    child.on("error", (error) => resolvePromise({ ok: false, detail: error.message }));
    child.on("close", (code) => {
      const ok = code === 0;
      const tail = capture ? summarizeCapturedTail(stdoutBuf, stderrBuf) : undefined;
      resolvePromise({
        ok,
        detail: ok ? undefined : `exit ${code ?? "null"}${tail ? ` (${tail})` : ""}`,
      });
    });
  });
}

export interface LabStatusReport {
  readonly root: string;
  readonly revision: string;
  readonly pages: number;
  readonly skipped: number;
  readonly diagrams: number;
  readonly incrementalCache: {
    readonly hits: number;
    readonly misses: number;
    readonly durationMs: number;
  } | null;
  readonly workflowLock: ReturnType<typeof inspectWorkflowLock>;
}

export async function collectLabStatus(root: string): Promise<LabStatusReport> {
  const resolvedRoot = resolve(root);
  const snapshot = await readReaderSnapshot(resolvedRoot);
  const stats = getLastIncrementalCacheStats(resolvedRoot);
  return {
    root: resolvedRoot,
    revision: snapshot.revision,
    pages: snapshot.registry.pages.length,
    skipped: snapshot.skipped.length,
    diagrams: snapshot.diagrams.length,
    incrementalCache: stats ? { hits: stats.hits, misses: stats.misses, durationMs: stats.durationMs } : null,
    workflowLock: inspectWorkflowLock(resolvedRoot),
  };
}

export function buildLabDagNodes(
  root: string,
  options?: LabSpawnOptions,
): LabTaskNode<{ readonly root: string }>[] {
  const pnpmStep = (
    id: string,
    description: string,
    deps: readonly string[],
    args: readonly string[],
  ): LabTaskNode<{ readonly root: string }> => ({
    id,
    description,
    deps,
    run: () => runPnpm(root, args, options),
  });

  return [
    pnpmStep("check:deps", "Verify strict layer dependency boundaries", [], ["run", "check:deps"]),
    pnpmStep(
      "typecheck",
      "Run full TypeScript project build check (tsc -b --noEmit)",
      [],
      ["run", "typecheck"],
    ),
    pnpmStep("lint", "Run Biome lint and format check", [], ["run", "lint"]),
    pnpmStep(
      "wiki:build",
      "Rebuild registry.json & wiki/index.md from live markdown",
      [],
      ["run", "wiki:build"],
    ),
    pnpmStep("wiki:diagrams", "Build/refresh SVG diagram artifacts", [], ["run", "wiki:diagrams"]),
    pnpmStep(
      "wiki:diagrams:check",
      "Verify diagram specs match SVG outputs",
      [],
      ["run", "wiki:diagrams", "--", "--check"],
    ),
    pnpmStep(
      "check:content",
      "Verify registry parity with disk markdown (read-only; never auto-builds)",
      [],
      ["run", "check:content"],
    ),
    pnpmStep("wiki:lint", "Run wiki semantic & citation lint (read-only)", [], ["run", "wiki:lint"]),
    {
      id: "snapshot:warm",
      description: "Warm lock-free incremental snapshot & compilation cache",
      deps: ["wiki:build"],
      run: async (ctx) => {
        const snap = await readReaderSnapshot(ctx.root);
        const stats = getLastIncrementalCacheStats(ctx.root);
        const detail = stats
          ? `rev=${snap.revision.slice(0, 10)} pages=${snap.registry.pages.length} cache=${stats.hits}hit/${stats.misses}miss (${stats.durationMs}ms)`
          : `rev=${snap.revision.slice(0, 10)} pages=${snap.registry.pages.length}`;
        return { ok: true, detail };
      },
    },
    pnpmStep(
      "vite:build",
      "Build production static bundle via Vite",
      ["check:deps", "typecheck", "snapshot:warm"],
      ["exec", "vite", "build"],
    ),
    pnpmStep(
      "test:unit",
      "Run fast pure unit test tier",
      ["typecheck", "wiki:diagrams:check", "wiki:lint"],
      ["run", "test:unit"],
    ),
  ];
}

export const LAB_COMMAND_TARGETS: Readonly<Record<"build" | "check" | "verify" | "sync", readonly string[]>> =
  {
    build: ["vite:build"],
    check: ["typecheck", "lint", "check:deps", "check:content", "wiki:diagrams:check", "wiki:lint"],
    verify: [
      "typecheck",
      "lint",
      "check:deps",
      "check:content",
      "wiki:diagrams:check",
      "wiki:lint",
      "test:unit",
    ],
    sync: ["wiki:build", "wiki:diagrams", "snapshot:warm"],
  };

function printHelp(): void {
  console.log(
    [
      "infra-lab unified DAG CLI — pnpm lab <command> [flags]",
      "",
      "Commands:",
      "  build    Topological check:deps -> wiki:build -> snapshot:warm -> typecheck -> vite build",
      "  check    Topological typecheck -> lint -> check:deps -> check:content -> diagrams -> wiki:lint",
      "  verify   Full check DAG + fast unit test tier (pnpm test:unit)",
      "  sync     Rebuild local wiki registry, diagrams, and warm incremental cache",
      "  serve    Start unified Vite web + local API server (pnpm dev:all)",
      "  mcp      Start zero-divergence read-only MCP stdio server (pnpm wiki:mcp)",
      "  status   Lock-free snapshot, incremental cache, and workflow.lock health check",
      "",
      "Flags:",
      "  --dry-run   Print resolved topological DAG plan without running steps",
      "  --json      Emit machine-readable JSON summary (supported on status & DAG commands)",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const root = process.cwd();
  const parsed = parseLabCliArgs(process.argv.slice(2));

  if (parsed.command === "help") {
    printHelp();
    return;
  }

  if (parsed.command === "status") {
    const status = await collectLabStatus(root);
    if (parsed.json) {
      console.log(JSON.stringify(status, null, 2));
    } else {
      console.log(
        `revision:      ${status.revision.slice(0, 12)} (${status.pages} pages, ${status.diagrams} diagrams, ${status.skipped} skipped)`,
      );
      console.log(
        `cache:         ${
          status.incrementalCache
            ? `${status.incrementalCache.hits} hits / ${status.incrementalCache.misses} misses (${status.incrementalCache.durationMs}ms)`
            : "warm (shared snapshot hit)"
        }`,
      );
      console.log(
        `workflow.lock: ${status.workflowLock.state}${"pid" in status.workflowLock && status.workflowLock.pid ? ` (pid=${status.workflowLock.pid})` : ""}`,
      );
    }
    return;
  }

  if (parsed.command === "serve" || parsed.command === "mcp") {
    const scriptArgs = parsed.command === "serve" ? ["run", "dev:all"] : ["run", "wiki:mcp"];
    const targetCmd = `pnpm ${scriptArgs.join(" ")}`;
    if (parsed.dryRun) {
      if (parsed.json) {
        console.log(
          JSON.stringify({ ok: true, command: parsed.command, dryRun: true, target: targetCmd }, null, 2),
        );
      } else {
        console.log(`[lab] DRY-RUN ${parsed.command} -> ${targetCmd}`);
      }
      return;
    }
    if (parsed.json) {
      console.error(
        `[lab] --json is not supported on live "${parsed.command}" sessions because stdout carries live protocol/daemon traffic (use --dry-run --json to inspect the target command).`,
      );
      process.exitCode = 2;
      return;
    }
    const outcome = await runPnpm(root, scriptArgs);
    if (!outcome.ok) process.exitCode = 1;
    return;
  }

  const targets = LAB_COMMAND_TARGETS[parsed.command];
  const nodes = buildLabDagNodes(root, { captureOutput: parsed.json });
  const report = await executeDag(
    nodes,
    targets,
    { root },
    {
      dryRun: parsed.dryRun,
      onStepStart: (node) => {
        if (!parsed.json) console.log(`[lab] -> ${node.id} (${node.description})`);
      },
      onStepEnd: (step) => {
        if (!parsed.json) {
          const suffix = step.detail ? ` — ${step.detail}` : "";
          console.log(`[lab] ${step.status.toUpperCase()} ${step.id} (${step.durationMs}ms)${suffix}`);
        }
      },
    },
  );

  if (parsed.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `[lab] ${report.ok ? "DONE" : "FAILED"} ${parsed.command} in ${report.totalMs}ms (${report.order.join(" -> ")})`,
    );
  }
  if (!report.ok) process.exitCode = 1;
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntry) {
  void main();
}
