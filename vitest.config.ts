import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { defineConfig } from "vitest/config";
import type { wikiReaderPlugin as WikiReaderPluginFn } from "./scripts/wiki/reader-plugin.ts";

const rawWorkers = Number(process.env.VITEST_MAX_WORKERS);
const envWorkers = Number.isInteger(rawWorkers) && rawWorkers > 0 ? rawWorkers : undefined;
const localWorkers = Math.min(8, Math.max(4, Math.floor(availableParallelism() * 0.75)));
const resolvedWorkers = envWorkers ?? (process.env.CI ? 1 : localWorkers);

export default defineConfig(async () => {
  const readerPluginPath = fileURLToPath(new URL("./scripts/wiki/reader-plugin.ts", import.meta.url));
  const { module: readerPluginMod } = await runnerImport<{ wikiReaderPlugin: typeof WikiReaderPluginFn }>(
    readerPluginPath,
  );

  return {
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    test: {
      environment: "node",
      // Windows forks can fail at spawn (EPERM) before a test runs. Keep isolated workers,
      // but avoid a fresh OS process for each file; CLI tests still spawn the actual CLI.
      pool: process.platform === "win32" ? "threads" : "forks",
      // Keep 2-vCPU CI runners serialized while letting multi-core local desktops scale up cleanly.
      maxWorkers: resolvedWorkers,
      projects: [
        {
          extends: true,
          plugins: [readerPluginMod.wikiReaderPlugin({ vitestPrewarmCache: true })],
          test: {
            name: "unit",
            include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
            globalSetup: ["./scripts/wiki/vitest-global-setup.ts"],
            // Persist Vite TS/TSX module transforms locally across unit runs (Vitest skips `\0`/`virtual:` modules);
            // keep off in ephemeral CI and off on fsync-heavy wiki-integration to avoid NTFS write contention.
            fsModuleCache: !process.env.CI,
            maxWorkers: resolvedWorkers,
            // First import of virtual:wiki-reader-* uses content-hashed prewarmed cache; 2-vCPU CI keeps headroom.
            testTimeout: process.env.CI ? 60_000 : 20_000,
          },
        },
        {
          extends: true,
          test: {
            name: "wiki-integration",
            include: ["scripts/**/*.test.ts", "server/**/*.test.ts"],
            maxWorkers: resolvedWorkers,
            // Real CLI children and fixture snapshots need setup, fsync and cleanup headroom.
            // Functional assertions and individual test deadlines remain unchanged.
            testTimeout: process.env.CI ? 60_000 : 45_000,
            hookTimeout: 60_000,
          },
        },
      ],
    },
  };
});
