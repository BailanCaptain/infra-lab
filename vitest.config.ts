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
    // Serialize filesystem/CLI fixtures on Windows; cap GitHub Actions 2-vCPU Ubuntu runners at 2 workers to prevent fork CPU/RAM starvation.
    maxWorkers: process.platform === "win32" ? 1 : process.env.CI ? 2 : 4,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
          // First import of virtual:wiki-reader-* under 4 parallel Linux forks compiles all 196 pages.
          testTimeout: 20_000,
        },
      },
      {
        extends: true,
        test: {
          name: "wiki-integration",
          include: ["scripts/**/*.test.ts", "server/**/*.test.ts"],
          // Real CLI children have a 20s deadline; allow setup, fsync and cleanup around it.
          // Functional assertions and individual test deadlines remain unchanged.
          testTimeout: 30_000,
        },
      },
    ],
  },
});
