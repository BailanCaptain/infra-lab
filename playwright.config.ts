import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.PLAYWRIGHT_PORT || 4173);
const USE_PREVIEW = process.env.PLAYWRIGHT_PREVIEW === "1";
const SHARED_SERVER = process.env.PLAYWRIGHT_SHARED_SERVER === "1";

const rawWorkers = Number(process.env.PLAYWRIGHT_WORKERS);
// Default to 1 in config so raw unfiltered `npx playwright test` and CI never contend CPU/GPU
// between functional specs and timing/WebGL-sensitive specs; `scripts/run-playwright.mjs` runs
// `chromium` in parallel first, then `chromium-perf` strictly serialized (`--workers=1`).
const workers = Number.isInteger(rawWorkers) && rawWorkers > 0 ? rawWorkers : 1;

/**
 * Specs with strict rAF / 0.0 Hz idle-sleep / <1s nav timing / heavy WebGL context-slot assertions.
 * Mathematically partitioned against `chromium` (`testIgnore: PERF_SPEC_PATTERNS`) so every spec
 * runs in exactly one project (zero duplicates, zero omissions, zero single-file dependency fan-out).
 */
export const PERF_SPEC_PATTERNS = [
  "**/collective-scenes.spec.ts",
  "**/hardware-continuity.spec.ts",
  "**/inference-scenes.spec.ts",
  "**/intro.spec.ts",
  "**/site-continuity.spec.ts",
  "**/site-navigation.spec.ts",
  "**/parallel-playback.spec.ts",
  "**/pixel-journey.spec.ts",
  "**/water-town.spec.ts",
  "**/wiki-navigation-performance.spec.ts",
  "**/webgl-lifecycle.spec.ts",
  "**/wiki-scenes.spec.ts",
  "**/wiki-3d-scenes-audit.spec.ts",
  "**/workbench-v2-visual.spec.ts",
  "**/workbench-v2-webgl.spec.ts",
];

const chromiumUse = {
  browserName: "chromium" as const,
  launchOptions: {
    args: ["--proxy-bypass-list=<-loopback>", "--enable-unsafe-swiftshader"],
  },
};

export default defineConfig({
  testDir: "tests",
  timeout: process.env.CI ? 180_000 : 90_000,
  expect: { timeout: process.env.CI ? 25_000 : 15_000 },
  fullyParallel: false,
  workers,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.GITHUB_ACTIONS ? [["github"], ["list"]] : [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    trace: "retain-on-failure",
  },
  webServer: {
    command: USE_PREVIEW
      ? `pnpm preview --port ${PORT} --strictPort`
      : `pnpm dev --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: SHARED_SERVER || !USE_PREVIEW,
    timeout: process.env.CI ? 180_000 : 90_000,
    env: { NODE_ENV: USE_PREVIEW ? "production" : "development" },
  },
  projects: [
    {
      name: "chromium",
      testIgnore: PERF_SPEC_PATTERNS,
      use: chromiumUse,
    },
    {
      name: "chromium-perf",
      testMatch: PERF_SPEC_PATTERNS,
      use: chromiumUse,
    },
  ],
});
