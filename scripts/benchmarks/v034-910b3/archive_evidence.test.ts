import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SUITE_DIR = dirname(fileURLToPath(import.meta.url));
const ARCHIVE_SCRIPT = join(SUITE_DIR, "archive_evidence.py");
const PY_TEST_SCRIPT = join(SUITE_DIR, "test_archive_evidence.py");

function resolvePythonBin(): string {
  for (const bin of ["python3", "python"]) {
    try {
      const out = execFileSync(bin, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      if (/Python 3\./.test(out)) return bin;
    } catch {
      // Try next candidate
    }
  }
  throw new Error("Neither python3 nor python (3.x) found on PATH");
}

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("v0.34.0 Ascend 910B3 bench-kit", () => {
  it("passes the Python unittest suite for collect_env, bench_client, and archive_evidence", () => {
    const py = resolvePythonBin();
    const out = execFileSync(py, ["-m", "unittest", "-v", PY_TEST_SCRIPT], {
      cwd: SUITE_DIR,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(out).toBeDefined();
  });

  it("generates a deterministic SHA-256 manifest, validates schema, and rejects tampering", () => {
    const py = resolvePythonBin();
    const tmp = mkdtempSync(join(tmpdir(), "v034-bench-kit-"));
    tempDirs.push(tmp);
    const bundleDir = join(tmp, "bundle");

    // Populate a synthetic v0.34.0 bundle using the helper in test_archive_evidence.py
    execFileSync(
      py,
      [
        "-c",
        `import sys; from pathlib import Path; sys.path.insert(0, ${JSON.stringify(SUITE_DIR)}); ` +
          `import test_archive_evidence as t; t.build_synthetic_bundle(Path(${JSON.stringify(bundleDir)}))`,
      ],
      { encoding: "utf8" },
    );

    const archiveStdout = execFileSync(
      py,
      [
        ARCHIVE_SCRIPT,
        bundleDir,
        "--suite",
        "both",
        "--expected-ref",
        "releases/v0.34.0",
        "--deterministic-timestamp",
        "2026-12-29T00:00:00Z",
      ],
      { encoding: "utf8" },
    );
    const archiveRes = JSON.parse(archiveStdout) as {
      bundle_root_sha256: string;
      file_count: number;
      validation_passed: boolean;
      confounders: {
        full_graph_kv_slice_resolved: boolean;
        pd_4p4d_graph_vs_eager_resolved: boolean;
      };
    };

    expect(archiveRes.validation_passed).toBe(true);
    expect(archiveRes.file_count).toBeGreaterThanOrEqual(20);
    expect(archiveRes.bundle_root_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(archiveRes.confounders.full_graph_kv_slice_resolved).toBe(true);
    expect(archiveRes.confounders.pd_4p4d_graph_vs_eager_resolved).toBe(true);

    // --verify passes cleanly
    const verifyStdout = execFileSync(py, [ARCHIVE_SCRIPT, bundleDir, "--verify"], { encoding: "utf8" });
    const verifyRes = JSON.parse(verifyStdout) as { ok: boolean; verified_files: number };
    expect(verifyRes.ok).toBe(true);
    expect(verifyRes.verified_files).toBe(archiveRes.file_count);

    // Tamper one byte -> --verify must exit non-zero
    const targetFile = join(bundleDir, "1card", "00_env", "env_fingerprint.json");
    writeFileSync(targetFile, `${readFileSync(targetFile, "utf8")}\n`, "utf8");
    let failed = false;
    try {
      execFileSync(py, [ARCHIVE_SCRIPT, bundleDir, "--verify"], { stdio: "pipe" });
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
  });
});
