import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const STUDIO_DIR = path.join(ROOT, "src/app/tools/studio");
const WORKBENCH_WORKER_DIR = path.join(ROOT, "src/app/tools/workbench/worker");
const DIST_ASSETS_DIR = path.join(ROOT, "dist/assets");

describe("Workbench worker bundle split & JSON minification guard", () => {
  it("retires legacy studio/ workers and keeps workbenchSim + workbenchSweep workers cleanly isolated", () => {
    expect(fs.existsSync(STUDIO_DIR)).toBe(false);

    const simWorkerPath = path.join(WORKBENCH_WORKER_DIR, "workbenchSim.worker.ts");
    const sweepWorkerPath = path.join(WORKBENCH_WORKER_DIR, "workbenchSweep.worker.ts");
    expect(fs.existsSync(simWorkerPath)).toBe(true);
    expect(fs.existsSync(sweepWorkerPath)).toBe(true);

    const simSrc = fs.readFileSync(simWorkerPath, "utf8");
    expect(simSrc).toContain("createWorkbenchWorkerEngine");
    expect(simSrc).not.toContain("../studio");

    const sweepSrc = fs.readFileSync(sweepWorkerPath, "utf8");
    expect(sweepSrc).toContain("createSweepWorkerEngine");
    expect(sweepSrc).not.toContain("../studio");
  });

  it("verifies built dist/assets workbench worker bundles, lightweight wiki search worker, and minified sim JSON", () => {
    if (!fs.existsSync(DIST_ASSETS_DIR)) return;

    const files = fs.readdirSync(DIST_ASSETS_DIR);
    const sourceMtime = Math.max(
      fs.statSync(path.join(WORKBENCH_WORKER_DIR, "workbenchSim.worker.ts")).mtimeMs,
      fs.statSync(path.join(WORKBENCH_WORKER_DIR, "workbenchSweep.worker.ts")).mtimeMs,
      fs.statSync(path.join(ROOT, "src/app/pages/ToolsPage.tsx")).mtimeMs,
      fs.statSync(path.join(ROOT, "src/app/tools/workbench/InferenceWorkbench.tsx")).mtimeMs,
      fs.statSync(path.join(ROOT, "src/app/tools")).mtimeMs,
    );
    const newestDistMtime = files.reduce(
      (max, f) => Math.max(max, fs.statSync(path.join(DIST_ASSETS_DIR, f)).mtimeMs),
      0,
    );
    if (
      process.env.CHECK_BUILT_BUNDLES !== "1" &&
      (newestDistMtime < sourceMtime || !files.some((f) => f.startsWith("workbenchSim.worker-")))
    ) {
      // Pre-build stale dist/assets; enforced strictly when CHECK_BUILT_BUNDLES=1 or after `pnpm build`.
      return;
    }

    for (const legacyPrefix of [
      "studio.worker-",
      "experiment.worker-",
      "measurement.worker-",
      "traffic.worker-",
    ]) {
      expect(files.some((f) => f.startsWith(legacyPrefix))).toBe(false);
    }

    // Wiki search worker (`src/content/wiki/search.worker.ts`) must remain lightweight.
    for (const wikiSearchWorker of files.filter((f) => f.startsWith("search.worker-") && f.endsWith(".js"))) {
      const fullPath = path.join(DIST_ASSETS_DIR, wikiSearchWorker);
      expect(fs.statSync(fullPath).size).toBeLessThanOrEqual(100 * 1024);
      const text = fs.readFileSync(fullPath, "utf8");
      expect(text).not.toContain('"indexPrefill:');
      expect(text).not.toContain("deployCalculator");
      expect(text).not.toContain("modelslim");
    }

    const simWorkerFile = files.find((f) => f.startsWith("workbenchSim.worker-") && f.endsWith(".js"));
    const sweepWorkerFile = files.find((f) => f.startsWith("workbenchSweep.worker-") && f.endsWith(".js"));
    expect(simWorkerFile).toBeDefined();
    expect(sweepWorkerFile).toBeDefined();

    for (const file of [simWorkerFile!, sweepWorkerFile!]) {
      const text = fs.readFileSync(path.join(DIST_ASSETS_DIR, file), "utf8");
      expect(text).not.toContain('"indexPrefill:');
      expect(text).not.toContain('"dsv3_dc_1tok.csv"');
    }

    for (const stem of ["kernels-", "forwardWindows-"]) {
      const jsonFile = files.find((f) => f.startsWith(stem) && f.endsWith(".json"));
      if (!jsonFile) continue;
      const jsonText = fs.readFileSync(path.join(DIST_ASSETS_DIR, jsonFile), "utf8");
      expect(jsonText).not.toContain("\n  ");
    }
  });
});
