import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const STUDIO_DIR = path.join(ROOT, "src/app/tools/studio");
const WORKBENCH_WORKER_DIR = path.join(ROOT, "src/app/tools/workbench/worker");
const DIST_ASSETS_DIR = path.join(ROOT, "dist/assets");

describe("Workbench worker bundle split & JSON minification guard", () => {
  it("retires legacy studio/ directory and unifies workbench sim + sweep into workbenchUnified.worker.ts", () => {
    expect(fs.existsSync(STUDIO_DIR)).toBe(false);

    const unifiedWorkerPath = path.join(WORKBENCH_WORKER_DIR, "workbenchUnified.worker.ts");
    expect(fs.existsSync(unifiedWorkerPath)).toBe(true);
    expect(fs.existsSync(path.join(WORKBENCH_WORKER_DIR, "workbenchSim.worker.ts"))).toBe(false);
    expect(fs.existsSync(path.join(WORKBENCH_WORKER_DIR, "workbenchSweep.worker.ts"))).toBe(false);
  });

  it("verifies single unified dist/assets workbench worker bundle, lightweight wiki search worker, and minified sim JSON", () => {
    const strict = process.env.CHECK_BUILT_BUNDLES === "1";
    if (!fs.existsSync(DIST_ASSETS_DIR)) {
      if (strict) {
        throw new Error(
          `CHECK_BUILT_BUNDLES=1 requires built dist/assets at ${DIST_ASSETS_DIR}; run \`pnpm build\` first.`,
        );
      }
      return;
    }

    const files = fs.readdirSync(DIST_ASSETS_DIR);
    const sourceMtime = Math.max(
      fs.statSync(path.join(WORKBENCH_WORKER_DIR, "workbenchUnified.worker.ts")).mtimeMs,
      fs.statSync(path.join(ROOT, "src/app/pages/ToolsPage.tsx")).mtimeMs,
      fs.statSync(path.join(ROOT, "src/app/tools/workbench/InferenceWorkbench.tsx")).mtimeMs,
      fs.statSync(path.join(ROOT, "src/app/tools")).mtimeMs,
    );
    const newestDistMtime = files.reduce(
      (max, f) => Math.max(max, fs.statSync(path.join(DIST_ASSETS_DIR, f)).mtimeMs),
      0,
    );
    if (
      !strict &&
      (newestDistMtime < sourceMtime || !files.some((f) => f.startsWith("workbenchUnified.worker-")))
    ) {
      // Pre-build stale dist/assets during local pre-build integration test; enforced strictly in CI via CHECK_BUILT_BUNDLES=1.
      return;
    }

    for (const legacyPrefix of [
      "studio.worker-",
      "experiment.worker-",
      "measurement.worker-",
      "traffic.worker-",
      "workbenchSim.worker-",
      "workbenchSweep.worker-",
    ]) {
      expect(
        files.some((f) => f.startsWith(legacyPrefix)),
        legacyPrefix,
      ).toBe(false);
    }

    // Wiki search worker (`src/content/wiki/search.worker.ts`) must exist and remain lightweight.
    const wikiSearchWorkers = files.filter((f) => f.startsWith("search.worker-") && f.endsWith(".js"));
    expect(wikiSearchWorkers.length, "dist/assets must emit search.worker-*.js").toBeGreaterThan(0);
    for (const wikiSearchWorker of wikiSearchWorkers) {
      const fullPath = path.join(DIST_ASSETS_DIR, wikiSearchWorker);
      const size = fs.statSync(fullPath).size;
      expect(size).toBeGreaterThan(0);
      expect(size).toBeLessThanOrEqual(100 * 1024);
      const text = fs.readFileSync(fullPath, "utf8");
      expect(text).not.toContain('"indexPrefill:');
      expect(text).not.toContain("deployCalculator");
      expect(text).not.toContain("modelslim");
    }

    const unifiedWorkerFiles = files.filter(
      (f) => f.startsWith("workbenchUnified.worker-") && f.endsWith(".js"),
    );
    expect(
      unifiedWorkerFiles,
      "dist/assets must emit exactly one unified workbenchUnified.worker-*.js bundle",
    ).toHaveLength(1);

    const unifiedPath = path.join(DIST_ASSETS_DIR, unifiedWorkerFiles[0]!);
    expect(fs.statSync(unifiedPath).size).toBeGreaterThan(0);
    const unifiedText = fs.readFileSync(unifiedPath, "utf8");
    expect(unifiedText).not.toContain('"indexPrefill:');
    expect(unifiedText).not.toContain('"dsv3_dc_1tok.csv"');
    // Built-in preset & worker config parsing must not statically bundle the `yaml` AST parser
    expect(unifiedText).not.toContain("YAMLParseError");
    expect(unifiedText).not.toContain("yamlAstRedactor");

    // Required emitted simulation JSON assets must exist, parse as valid JSON, and be strictly minified.
    for (const stem of ["kernels-", "public-"]) {
      const jsonFile = files.find((f) => f.startsWith(stem) && f.endsWith(".json"));
      expect(jsonFile, `dist/assets must emit minified ${stem}*.json`).toBeDefined();
      const jsonText = fs.readFileSync(path.join(DIST_ASSETS_DIR, jsonFile!), "utf8");
      expect(jsonText.length).toBeGreaterThan(100);
      const parsed: unknown = JSON.parse(jsonText);
      expect(jsonText.trim(), `${jsonFile} must be strictly minified JSON`).toBe(JSON.stringify(parsed));
    }
    for (const optionalStem of ["forwardWindows-", "modelslim-"]) {
      const jsonFile = files.find((f) => f.startsWith(optionalStem) && f.endsWith(".json"));
      if (!jsonFile) continue;
      const jsonText = fs.readFileSync(path.join(DIST_ASSETS_DIR, jsonFile), "utf8");
      const parsed: unknown = JSON.parse(jsonText);
      expect(jsonText.trim(), `${jsonFile} must be strictly minified JSON`).toBe(JSON.stringify(parsed));
    }
  });
});
