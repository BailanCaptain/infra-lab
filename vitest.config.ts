import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { wikiReaderPlugin } from "./scripts/wiki/reader-plugin";

export default defineConfig({
  plugins: [wikiReaderPlugin()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    // Windows forks can fail at spawn (EPERM) before a test runs. Keep isolated workers,
    // but avoid a fresh OS process for each file; CLI tests still spawn the actual CLI.
    pool: process.platform === "win32" ? "threads" : "forks",
    // Serialize filesystem/CLI fixtures on Windows and 2-vCPU CI runners to avoid fork CPU/RAM contention.
    maxWorkers: process.platform === "win32" || process.env.CI ? 1 : 4,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
          // First import of virtual:wiki-reader-* compiles all 206 pages; 2-vCPU CI runners need extra headroom.
          testTimeout: process.env.CI ? 60_000 : 20_000,
        },
      },
      {
        extends: true,
        test: {
          name: "wiki-integration",
          include: ["scripts/**/*.test.ts", "server/**/*.test.ts"],
          // Real CLI children have a 20s deadline; allow setup, fsync and cleanup around it.
          // Functional assertions and individual test deadlines remain unchanged.
          testTimeout: process.env.CI ? 60_000 : 30_000,
        },
      },
    ],
  },
});
