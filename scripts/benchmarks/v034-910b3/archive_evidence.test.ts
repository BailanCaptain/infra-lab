import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

  it("rejects empty profiler outputs, zero KV transfer samples, stale startup_ok=false summaries, and redacts credentials", () => {
    const py = resolvePythonBin();
    const tmp = mkdtempSync(join(tmpdir(), "v034-bench-neg-"));
    tempDirs.push(tmp);
    const bundleDir = join(tmp, "bundle");

    execFileSync(
      py,
      [
        "-c",
        `import sys; from pathlib import Path; sys.path.insert(0, ${JSON.stringify(SUITE_DIR)}); ` +
          `import test_archive_evidence as t; t.build_synthetic_bundle(Path(${JSON.stringify(bundleDir)}))`,
      ],
      { encoding: "utf8" },
    );

    // 1. Corrupt Confounder #1 with empty op_statistic_files & Confounder #2 with 0 transfer samples -> exit non-zero
    const fullSlicePath = join(
      bundleDir,
      "1card",
      "04_full_graph_kv_slice",
      "full_u075",
      "kv_slice_summary.json",
    );
    const origSlice = JSON.parse(readFileSync(fullSlicePath, "utf8")) as Record<string, unknown>;
    writeFileSync(
      fullSlicePath,
      JSON.stringify({ ...origSlice, op_statistic_files: [], fia_op_count: 0 }, null, 2),
      "utf8",
    );

    const armETransferPath = join(
      bundleDir,
      "8card",
      "04_pd_4p4d_controlled_ab",
      "arm_e_4p4d_graph_layerwise",
      "pd_transfer_stats.json",
    );
    const origTransfer = readFileSync(armETransferPath, "utf8");
    writeFileSync(
      armETransferPath,
      JSON.stringify({ transfer_samples: 0, transfer_median_ms: null }, null, 2),
      "utf8",
    );

    let badExit = false;
    try {
      execFileSync(py, [ARCHIVE_SCRIPT, bundleDir, "--suite", "both"], { stdio: "pipe" });
    } catch {
      badExit = true;
    }
    expect(badExit).toBe(true);
    const badReport = JSON.parse(readFileSync(join(bundleDir, "validation_report.json"), "utf8")) as {
      passed: boolean;
      confounders: { full_graph_kv_slice_resolved: boolean; pd_4p4d_graph_vs_eager_resolved: boolean };
    };
    expect(badReport.passed).toBe(false);
    expect(badReport.confounders.full_graph_kv_slice_resolved).toBe(false);
    expect(badReport.confounders.pd_4p4d_graph_vs_eager_resolved).toBe(false);

    // 2. Restore valid confounders, plant plaintext credentials in env_vars.txt, and verify redaction before archiving
    writeFileSync(fullSlicePath, JSON.stringify(origSlice, null, 2), "utf8");
    writeFileSync(armETransferPath, origTransfer, "utf8");
    const envVarsPath = join(bundleDir, "1card", "00_env", "raw_env", "env_vars.txt");
    mkdirSync(dirname(envVarsPath), { recursive: true });
    writeFileSync(
      envVarsPath,
      "VLLM_API_KEY=sk-test-credential-999\nRAY_REDIS_PASSWORD=ray-pw-secret\nASCEND_RT_VISIBLE_DEVICES=0\n",
      "utf8",
    );
    const outJson = JSON.parse(
      execFileSync(py, [ARCHIVE_SCRIPT, bundleDir, "--suite", "both"], { encoding: "utf8" }),
    ) as { validation_passed: boolean };
    expect(outJson.validation_passed).toBe(true);
    const redactedText = readFileSync(envVarsPath, "utf8");
    expect(redactedText).toContain("VLLM_API_KEY=<REDACTED>");
    expect(redactedText).toContain("RAY_REDIS_PASSWORD=<REDACTED>");
    expect(redactedText).not.toContain("sk-test-credential-999");
    expect(redactedText).not.toContain("ray-pw-secret");
  });

  it("enforces Stage 4 shell & runbook invariants (--profiler-config, setsid/-pgid, NO_PROXY, /healthcheck, Layerwise regex)", () => {
    const commonSh = readFileSync(join(SUITE_DIR, "common.sh"), "utf8");
    const run1c = readFileSync(join(SUITE_DIR, "run_1card_suite.sh"), "utf8");
    const run8c = readFileSync(join(SUITE_DIR, "run_8card_suite.sh"), "utf8");
    const runbook = readFileSync(
      join(SUITE_DIR, "..", "..", "..", "docs", "benchmarks", "v034-cannlab-runbook.md"),
      "utf8",
    );

    expect(run1c).toContain("--profiler-config");
    expect(run1c).not.toContain("VLLM_TORCH_PROFILER_DIR=");
    expect(run1c).not.toContain("|| log_warn");
    expect(run8c).not.toContain("|| log_warn");
    expect(run8c).not.toContain("sleep 3");
    expect(run8c).toContain('"/healthcheck"');
    expect(run8c).toContain("VLLM_LOGGING_CONFIG_PATH=");
    expect(run8c).toContain("vllm_ascend.distributed.kv_transfer");
    expect(run8c).toContain("BENCH_UNIQUE_PREFIX=1");
    const pgrpToken = ['"-$', '{pgid}"'].join("");
    expect(commonSh).toContain(`kill -TERM -- ${pgrpToken}`);
    expect(commonSh).toContain(`kill -KILL -- ${pgrpToken}`);
    expect(commonSh).toContain("--noproxy '*' --max-time 3");
    expect(commonSh).toContain("/home/developer/Ascend/cann-*/set_env.sh");
    expect(commonSh).toContain("nnal/atb/set_env.sh");
    expect(commonSh).toContain("unset ASCEND_VISIBLE_DEVICES");
    expect(runbook).toContain("--profiler-config");
    expect(runbook).not.toMatch(/通过\s+`VLLM_TORCH_PROFILER_DIR`/);

    // Live Bash execution test for wait_for_npu_hbm_release (stubbed npu-smi) & NO_PROXY=* safe splitting
    const gitBashCandidates = ["C:\\Program Files\\Git\\bin\\bash.exe", "/bin/bash", "/usr/bin/bash"];
    const bashBin = gitBashCandidates.find((p) => existsSync(p));
    if (bashBin) {
      const stubDir = mkdtempSync(join(tmpdir(), "v034-npusmi-stub-"));
      tempDirs.push(stubDir);
      const stubScript = join(stubDir, "npu-smi");
      writeFileSync(
        stubScript,
        `${[
          "#!/usr/bin/env bash",
          "cat <<'EOF'",
          "+------------------------------------------------------------------------------------------------+",
          "| npu-smi 25.5.0                   Version: 25.5.0                                               |",
          "+---------------------------+---------------+----------------------------------------------------+",
          "| 0     910B3               | OK            | 88.0        33                0    / 0             |",
          "| 0                         | 0000:00:00.0  | 0           0    / 0          3427 / 65536         |",
          "+===========================+===============+====================================================+",
          "EOF",
        ].join("\n")}\n`,
        "utf8",
      );
      chmodSync(stubScript, 0o755);

      const py = resolvePythonBin();
      const bashSuiteDir = SUITE_DIR.replace(/\\/g, "/").replace(
        /^([A-Za-z]):/,
        (_, d: string) => `/${d.toLowerCase()}`,
      );
      const bashStubDir = stubDir
        .replace(/\\/g, "/")
        .replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
      const bashOut = execFileSync(
        bashBin,
        [
          "-c",
          `export PATH="${bashStubDir}:$PATH"; export PYTHON_BIN=${JSON.stringify(py)}; ` +
            `source "${bashSuiteDir}/common.sh"; ` +
            `unset NO_PROXY no_proxy; configure_loopback_no_proxy '10.0.0.8'; ` +
            `printf 'NO_PROXY_UNSET=%s\\n' "$NO_PROXY"; ` +
            `export NO_PROXY='*'; export no_proxy=''; configure_loopback_no_proxy '10.0.0.8'; ` +
            `printf 'NO_PROXY=%s\\n' "$NO_PROXY"; ` +
            `wait_for_npu_hbm_release 0 8192 2 && echo HBM_IDLE_OK`,
        ],
        { encoding: "utf8" },
      );
      expect(bashOut).toContain("NO_PROXY_UNSET=127.0.0.1,localhost,::1,10.0.0.8");
      expect(bashOut).toContain("NO_PROXY=127.0.0.1,localhost,::1,10.0.0.8,*");
      expect(bashOut).toContain("HBM_IDLE_OK");
    }
  });
});
