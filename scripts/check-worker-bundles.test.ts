import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const STUDIO_DIR = path.join(ROOT, "src/app/tools/studio");
const DIST_ASSETS_DIR = path.join(ROOT, "dist/assets");

describe("WP1 Studio worker bundle deduplication & JSON split guard", () => {
  it("retires the 4 legacy workers and keeps studio.worker.ts + studioImportTasks.ts cleanly split", () => {
    for (const legacy of [
      "search.worker.ts",
      "experiment.worker.ts",
      "measurement.worker.ts",
      "traffic.worker.ts",
    ]) {
      expect(fs.existsSync(path.join(STUDIO_DIR, legacy))).toBe(false);
    }

    const entrySrc = fs.readFileSync(path.join(STUDIO_DIR, "studio.worker.ts"), "utf8");
    expect(entrySrc).toContain('import("./studioImportTasks")');
    expect(entrySrc).toContain('import("./studioComputeTasks")');

    const importTasksSrc = fs.readFileSync(path.join(STUDIO_DIR, "studioImportTasks.ts"), "utf8");
    expect(importTasksSrc).not.toMatch(/from\s+["']\.\/(plan|search|archive|measurement)["']/);
    expect(importTasksSrc).not.toContain("deployCalculator");
    expect(importTasksSrc).not.toContain("kernels");
    expect(importTasksSrc).not.toContain("corpus");
    expect(importTasksSrc).not.toContain("modelslim");
  });

  it("verifies built dist/assets worker sizes, external minified JSON assets, and zero inlined large JSON", () => {
    if (!fs.existsSync(DIST_ASSETS_DIR)) return;

    const files = fs.readdirSync(DIST_ASSETS_DIR);
    const workerEntryMtime = fs.statSync(path.join(STUDIO_DIR, "studio.worker.ts")).mtimeMs;
    const newestDistMtime = files.reduce(
      (max, f) => Math.max(max, fs.statSync(path.join(DIST_ASSETS_DIR, f)).mtimeMs),
      0,
    );
    if (
      process.env.CHECK_BUILT_BUNDLES !== "1" &&
      (newestDistMtime < workerEntryMtime || !files.some((f) => f.startsWith("studio.worker-")))
    ) {
      // Pre-build stale dist/assets from before studio.worker.ts was built; enforced strictly when CHECK_BUILT_BUNDLES=1 or after `pnpm build`.
      return;
    }
    for (const legacyPrefix of ["experiment.worker-", "measurement.worker-", "traffic.worker-"]) {
      expect(files.some((f) => f.startsWith(legacyPrefix))).toBe(false);
    }

    // Wiki search worker (`src/content/wiki/search.worker.ts`) may emit `search.worker-*.js`;
    // ensure it is lightweight and never pulls in Studio compute/JSON payloads.
    for (const wikiSearchWorker of files.filter((f) => f.startsWith("search.worker-") && f.endsWith(".js"))) {
      const fullPath = path.join(DIST_ASSETS_DIR, wikiSearchWorker);
      expect(fs.statSync(fullPath).size).toBeLessThanOrEqual(100 * 1024);
      const text = fs.readFileSync(fullPath, "utf8");
      expect(text).not.toContain('"indexPrefill:');
      expect(text).not.toContain("deployCalculator");
      expect(text).not.toContain("modelslim");
    }

    const studioWorkerFile = files.find((f) => f.startsWith("studio.worker-") && f.endsWith(".js"));
    expect(studioWorkerFile).toBeDefined();

    const workerJsFiles = files.filter(
      (f) =>
        f.endsWith(".js") &&
        (f.startsWith("studio.worker-") ||
          f.startsWith("studioImportTasks-") ||
          f.startsWith("studioComputeTasks-")),
    );
    expect(workerJsFiles.length).toBeGreaterThanOrEqual(1);

    let totalWorkerBytes = 0;
    const forbiddenLargeJsonLiterals = [
      // kernels.json signature
      '"indexPrefill:',
      // public.json signature
      '"22911"',
      // modelslim.json signature
      '"descriptionSha256"',
      // forwardWindows.json signature
      '"dsv3_dc_1tok.csv"',
    ];

    for (const file of workerJsFiles) {
      const fullPath = path.join(DIST_ASSETS_DIR, file);
      const stat = fs.statSync(fullPath);
      totalWorkerBytes += stat.size;
      const text = fs.readFileSync(fullPath, "utf8");
      if (file.startsWith("studio.worker-")) {
        expect(stat.size).toBeLessThanOrEqual(30 * 1024);
      }
      if (file.startsWith("studioImportTasks-")) {
        expect(stat.size).toBeLessThanOrEqual(40 * 1024);
      }
      for (const literal of forbiddenLargeJsonLiterals) {
        if (literal === '"22911"' && file.startsWith("studioComputeTasks-")) continue;
        if (literal === '"descriptionSha256"' && file.startsWith("studioComputeTasks-")) continue;
        expect(text).not.toContain(literal);
      }
    }

    expect(totalWorkerBytes).toBeLessThanOrEqual(1_600_000);

    for (const stem of ["kernels-", "public-", "modelslim-", "forwardWindows-"]) {
      const jsonFile = files.find((f) => f.startsWith(stem) && f.endsWith(".json"));
      expect(jsonFile).toBeDefined();
      const jsonText = fs.readFileSync(path.join(DIST_ASSETS_DIR, jsonFile!), "utf8");
      expect(jsonText).not.toContain("\n  ");
    }
  });
});
