/**
 * Two-tier Playwright runner for `pnpm test:e2e` and `pnpm test:e2e:preview`:
 * - Targeted runs (any spec path, `--project`, `-g`/`--grep`, `--test-list`, `--shard`,
 *   `--list`, `--help`, `--ui`, malformed flag args, or `CI=true`): pass straight through
 *   to a single Playwright invocation (normalizing Windows backslashes on literal spec paths
 *   so `tests\foo.spec.ts` matches cleanly).
 * - Local full-suite runs: start one shared Vite preview/dev server, execute `chromium`
 *   functional specs in parallel (`min(4, max(2, floor(cpus/2)))`), then execute `chromium-perf`
 *   strictly serialized (`--workers=1`) with separate `--output` trace dirs, and always tear
 *   down the shared server cleanly before exiting.
 */
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const PLAYWRIGHT_CLI = resolve(REPO_ROOT, "node_modules/@playwright/test/cli.js");
const VITE_CLI = resolve(REPO_ROOT, "node_modules/vite/bin/vite.js");

const VALUE_FLAGS = new Set([
  "-c",
  "--config",
  "-g",
  "--grep",
  "--grep-invert",
  "-j",
  "--workers",
  "--project",
  "-o",
  "--output",
  "--reporter",
  "--retries",
  "--timeout",
  "--global-timeout",
  "--max-failures",
  "--shard",
  "--repeat-each",
  "--trace",
  "--browser",
  "--tsconfig",
  "--test-list",
  "--test-list-invert",
]);

const PASSTHROUGH_FLAGS = new Set([
  "--list",
  "--help",
  "-h",
  "--version",
  "-v",
  "--ui",
  "--debug",
  "--last-failed",
  "--only-changed",
  "-g",
  "--grep",
  "--grep-invert",
  "--test-list",
  "--test-list-invert",
  "--shard",
]);

function normalizePositionalArg(arg) {
  if (!arg.includes("\\")) return arg;
  if (/(?:^|\\)tests\\/i.test(arg) || /\.spec\.[cm]?[jt]sx?(?::\d+(?::\d+)?)?$/i.test(arg)) {
    return arg.replace(/\\+/g, "/");
  }
  return arg;
}

function parseCliArgs(rawArgs) {
  const args = [...rawArgs];
  let usePreview = process.env.PLAYWRIGHT_PREVIEW === "1";
  if (args[0] === "--preview") {
    usePreview = true;
    args.shift();
  }
  if (args[0] === "--") {
    args.shift();
  }

  const normalized = [];
  const normalizedForTwoPhase = [];
  let explicitWorkers;
  let explicitOutputDir;
  let hasPositional = false;
  let hasProject = false;
  let hasPassthrough = false;
  let hasBail = false;

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--") {
      normalized.push(token);
      normalizedForTwoPhase.push(token);
      for (let j = i + 1; j < args.length; j++) {
        hasPositional = true;
        const norm = normalizePositionalArg(args[j]);
        normalized.push(norm);
        normalizedForTwoPhase.push(norm);
      }
      break;
    }

    if (token.startsWith("-")) {
      const compactWorkers = /^-j(\d+)$/.exec(token);
      if (compactWorkers) {
        normalized.push(token);
        explicitWorkers = compactWorkers[1];
        continue;
      }

      const eqIdx = token.indexOf("=");
      const flagName = eqIdx >= 0 ? token.slice(0, eqIdx) : token;
      if (PASSTHROUGH_FLAGS.has(flagName)) hasPassthrough = true;
      if (flagName === "--project") hasProject = true;
      if (flagName === "-x" || flagName === "--bail" || token === "--max-failures=1") hasBail = true;
      if (flagName === "--max-failures" && eqIdx < 0 && args[i + 1] === "1") hasBail = true;

      if (flagName === "--workers" || flagName === "-j") {
        normalized.push(token);
        if (eqIdx >= 0) {
          const val = token.slice(eqIdx + 1);
          if (!val) hasPassthrough = true;
          else explicitWorkers = val;
        } else if (i + 1 < args.length) {
          explicitWorkers = args[++i];
          normalized.push(explicitWorkers);
        } else {
          // Dangling `--workers` / `-j`: let Playwright report its own CLI error.
          hasPassthrough = true;
        }
        continue;
      }

      if (flagName === "--output" || flagName === "-o") {
        normalized.push(token);
        if (eqIdx >= 0) {
          const val = token.slice(eqIdx + 1);
          if (!val) hasPassthrough = true;
          else explicitOutputDir = val;
        } else if (i + 1 < args.length) {
          explicitOutputDir = args[++i];
          normalized.push(explicitOutputDir);
        } else {
          hasPassthrough = true;
        }
        continue;
      }

      normalized.push(token);
      normalizedForTwoPhase.push(token);
      if (eqIdx < 0 && VALUE_FLAGS.has(flagName) && i + 1 < args.length) {
        const val = args[++i];
        normalized.push(val);
        normalizedForTwoPhase.push(val);
      }
      continue;
    }

    hasPositional = true;
    const norm = normalizePositionalArg(token);
    normalized.push(norm);
    normalizedForTwoPhase.push(norm);
  }

  return {
    usePreview,
    normalized,
    normalizedForTwoPhase,
    explicitWorkers,
    explicitOutputDir,
    hasPositional,
    hasProject,
    hasPassthrough,
    hasBail,
  };
}

function runPlaywright(pwArgs, extraEnv) {
  return new Promise((resolveExit, reject) => {
    const child = spawn(process.execPath, [PLAYWRIGHT_CLI, "test", ...pwArgs], {
      cwd: REPO_ROOT,
      stdio: "inherit",
      shell: false,
      env: { ...process.env, ...extraEnv },
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code !== null) resolveExit(code);
      else if (signal === "SIGINT") resolveExit(130);
      else if (signal === "SIGTERM") resolveExit(143);
      else resolveExit(signal ? 1 : 0);
    });
  });
}

async function isServerAlive(url) {
  try {
    const res = await fetch(url);
    return res.ok;
  } catch {
    return false;
  }
}

async function isPortServing(port) {
  return (
    (await isServerAlive(`http://127.0.0.1:${port}/`)) || (await isServerAlive(`http://localhost:${port}/`))
  );
}

async function startSharedServer(port, usePreview) {
  const url = `http://127.0.0.1:${port}/`;
  const alreadyListening = await isPortServing(port);
  if (alreadyListening) {
    if (usePreview) {
      throw new Error(
        `Port ${port} is already in use; refusing to run static preview tests against a pre-existing server.`,
      );
    }
    return { stop: async () => {} };
  }

  const viteArgs = usePreview
    ? [VITE_CLI, "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"]
    : [VITE_CLI, "--host", "127.0.0.1", "--port", String(port), "--strictPort"];

  const serverProc = spawn(process.execPath, viteArgs, {
    cwd: REPO_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
    windowsHide: true,
    env: { ...process.env, NODE_ENV: usePreview ? "production" : "development" },
  });

  let stdoutBuf = "";
  let stderrBuf = "";
  let readyBannerSeen = false;
  let exited = false;
  let exitCode = null;
  serverProc.stdout?.on("data", (chunk) => {
    stdoutBuf += String(chunk);
    const plain = stripVTControlCharacters(stdoutBuf);
    if (plain.includes("Local:") || plain.includes(`:${port}`)) {
      readyBannerSeen = true;
    }
  });
  serverProc.stderr?.on("data", (chunk) => {
    stderrBuf += String(chunk);
  });
  serverProc.on("exit", (code) => {
    exited = true;
    exitCode = code;
  });

  const stop = async () => {
    if (exited) return;
    await new Promise((done) => {
      const timer = setTimeout(done, 3000);
      serverProc.once("exit", () => {
        clearTimeout(timer);
        done();
      });
      serverProc.kill();
    });
  };

  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (exited) {
      throw new Error(`Shared Vite server exited early (code=${exitCode}): ${stderrBuf.trim()}`);
    }
    if (readyBannerSeen && (await isServerAlive(url)) && !exited) {
      return { stop };
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  await stop();
  throw new Error(`Timed out waiting for shared Vite server at ${url}: ${stderrBuf.trim()}`);
}

async function main() {
  const parsed = parseCliArgs(process.argv.slice(2));
  const baseEnv = parsed.usePreview ? { PLAYWRIGHT_PREVIEW: "1" } : {};

  const singlePhase =
    parsed.hasPositional || parsed.hasProject || parsed.hasPassthrough || Boolean(process.env.CI);

  if (singlePhase) {
    const code = await runPlaywright(parsed.normalized, baseEnv);
    process.exit(code);
  }

  const port = Number(process.env.PLAYWRIGHT_PORT || 4173);
  const rawEnvWorkers = Number(process.env.PLAYWRIGHT_WORKERS);
  const defaultWorkers =
    Number.isInteger(rawEnvWorkers) && rawEnvWorkers > 0
      ? rawEnvWorkers
      : Math.min(4, Math.max(2, Math.floor(availableParallelism() / 2)));
  const functionalWorkers = parsed.explicitWorkers ?? String(defaultWorkers);
  const baseOutDir = parsed.explicitOutputDir ?? "test-results";

  const server = await startSharedServer(port, parsed.usePreview);
  let interrupted = false;
  const onSignal = (sig) => {
    interrupted = true;
    void server.stop().finally(() => {
      process.exit(sig === "SIGINT" ? 130 : 143);
    });
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  let finalCode = 0;
  try {
    const sharedEnv = { ...baseEnv, PLAYWRIGHT_SHARED_SERVER: "1" };

    const phase1Args = [
      ...parsed.normalizedForTwoPhase,
      "--project=chromium",
      `--workers=${functionalWorkers}`,
      `--output=${join(baseOutDir, "chromium")}`,
    ];
    console.log(`[e2e] Phase 1/2: chromium (parallel, workers=${functionalWorkers})`);
    const status1 = await runPlaywright(phase1Args, sharedEnv);

    if (interrupted || (status1 !== 0 && (parsed.hasBail || status1 === 130 || status1 === 143))) {
      finalCode = status1;
    } else {
      const phase2Args = [
        ...parsed.normalizedForTwoPhase,
        "--project=chromium-perf",
        "--workers=1",
        `--output=${join(baseOutDir, "chromium-perf")}`,
      ];
      console.log("[e2e] Phase 2/2: chromium-perf (strict serial, workers=1)");
      const status2 = await runPlaywright(phase2Args, sharedEnv);
      finalCode = status1 !== 0 ? status1 : status2;
    }
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await server.stop();
  }

  process.exit(finalCode);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
