import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { wikiReaderPlugin } from "./scripts/wiki/reader-plugin";

const rawWorkers = Number(process.env.VITEST_MAX_WORKERS);
const envWorkers = Number.isInteger(rawWorkers) && rawWorkers > 0 ? rawWorkers : undefined;

export default defineConfig({
  plugins: [wikiReaderPlugin()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    // Windows forks can fail at spawn (EPERM) before a test runs. Keep isolated workers,
    // but avoid a fresh OS process for each file; CLI tests still spawn the actual CLI.
    pool: process.platform === "win32" ? "threads" : "forks",
    // Keep 2-vCPU CI runners serialized while letting local machines run worker pools in parallel.
    maxWorkers: envWorkers ?? (process.env.CI ? 1 : 4),
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
          // 4 workers delivers ~3.6x speedup while keeping wall-clock micro-benchmarks (<50ms) flake-free.
          maxWorkers: envWorkers ?? (process.env.CI ? 1 : 4),
          // First import of virtual:wiki-reader-* compiles all 206 pages; 2-vCPU CI runners need extra headroom.
          testTimeout: process.env.CI ? 60_000 : 20_000,
        },
      },
      {
        extends: true,
        test: {
          name: "wiki-integration",
          include: ["scripts/**/*.test.ts", "server/**/*.test.ts"],
          maxWorkers: envWorkers ?? (process.env.CI ? 1 : 4),
          // Real CLI children and full-wiki copy fixtures need setup, fsync and cleanup headroom.
          // Functional assertions and individual test deadlines remain unchanged.
          testTimeout: process.env.CI ? 60_000 : 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
