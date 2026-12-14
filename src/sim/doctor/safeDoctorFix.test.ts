import { describe, expect, it } from "vitest";
import { runPdConfigDoctor, runSingleConfigDoctor } from "./configDoctor";
import { PD_DOCTOR_PRESETS } from "./presets";
import { computeCommandDiff, planSafePdDoctorFix, planSafeSingleDoctorFix } from "./safeDoctorFix";

describe("safeDoctorFix deterministic [C] autofix engine", () => {
  it("adds --dtype float16 and aligns enable_npugraph_ex:false on 310P while preserving healthy/unknown flags and comments", () => {
    const cmd = [
      "# Atlas 310P production launch",
      "export ASCEND_RT_VISIBLE_DEVICES=0",
      "export VLLM_ASCEND_ENABLE_NZ=1",
      "# Keep custom telemetry flag",
      "vllm serve /models/Qwen3-8B-W8A8SC \\",
      "  --served-model-name qwen3-8b \\",
      "  --quantization ascend \\",
      "  --custom-org-flag custom_val \\",
      "  --gpu-memory-utilization 0.90 \\",
      '  --additional-config \'{"ascend_compilation_config":{"enable_npugraph_ex":true,"enable_static_kernel":true},"weight_nz_mode":1}\'',
    ].join("\n");

    const report = runSingleConfigDoctor(cmd, {
      mode: "full",
      hardwareFamily: "310P",
      version: "v0.30.0",
    });
    const plan = planSafeSingleDoctorFix(report);

    expect(plan.hasChanges).toBe(true);
    const ids = plan.changes.map((c) => c.id);
    expect(ids).toContain("fix-310p-add-dtype-float16");
    expect(ids).toContain("fix-strip-retired-envs");
    expect(ids).toContain("fix-310p-disable-npugraph-ex");
    expect(plan.changes.every((c) => c.evidenceLevel === "C")).toBe(true);

    // Preserves comments, healthy flags, unknown flags, and existing JSON keys
    expect(plan.fixedCommand).toContain("# Atlas 310P production launch");
    expect(plan.fixedCommand).toContain("# Keep custom telemetry flag");
    expect(plan.fixedCommand).toContain("export ASCEND_RT_VISIBLE_DEVICES=0");
    expect(plan.fixedCommand).toContain("--custom-org-flag custom_val");
    expect(plan.fixedCommand).toContain("--gpu-memory-utilization 0.90");
    expect(plan.fixedCommand).toContain("--dtype float16");
    expect(plan.fixedCommand).not.toContain("VLLM_ASCEND_ENABLE_NZ");
    expect(plan.fixedCommand).toContain('"enable_npugraph_ex":false');
    expect(plan.fixedCommand).not.toContain('"enable_static_kernel":true');
    expect(plan.fixedCommand).toContain('"weight_nz_mode":1');

    // Diff has both del and add lines
    expect(plan.diffLines.some((l) => l.kind === "del")).toBe(true);
    expect(plan.diffLines.some((l) => l.kind === "add")).toBe(true);

    // Re-running doctor on fixedCommand resolves all fixed issues & is 100% idempotent
    const afterReport = runSingleConfigDoctor(plan.fixedCommand, {
      mode: "full",
      hardwareFamily: "310P",
      version: "v0.30.0",
    });
    expect(afterReport.findings.some((f) => f.id === "d3-310p-requires-float16")).toBe(false);
    expect(afterReport.findings.some((f) => f.id === "d5-retired-ascend-env-var")).toBe(false);
    expect(afterReport.findings.some((f) => f.id === "d5-310p-npugraph-ex-downgrade")).toBe(false);
    expect(afterReport.findings.some((f) => f.id === "d5-solo-super-or-static-kernel-error")).toBe(false);

    const secondPlan = planSafeSingleDoctorFix(afterReport);
    expect(secondPlan.hasChanges).toBe(false);
    expect(secondPlan.fixedCommand).toBe(plan.fixedCommand);
  });

  it("renames CUDA_VISIBLE_DEVICES and downgrades VLLM_LOGGING_LEVEL=DEBUG across docker wrappers", () => {
    const cmd = [
      "docker run --rm --net host -e CUDA_VISIBLE_DEVICES=0,1 -e VLLM_ASCEND_ENABLE_MLAPO=0 -e VLLM_LOGGING_LEVEL=DEBUG -e MY_KEEP=1 ascend-vllm:latest \\",
      "vllm serve /models/Qwen3-8B -tp 2 --my-extra-flag=abc && echo done",
    ].join("\n");

    const report = runSingleConfigDoctor(cmd, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.30.0",
    });
    const plan = planSafeSingleDoctorFix(report);

    expect(plan.hasChanges).toBe(true);
    expect(plan.changes.map((c) => c.id)).toEqual([
      "fix-rename-cuda-visible-devices",
      "fix-strip-retired-envs",
      "fix-debug-logging-to-info",
    ]);

    expect(plan.fixedCommand).toContain(
      "docker run --rm --net host -e ASCEND_RT_VISIBLE_DEVICES=0,1 -e VLLM_LOGGING_LEVEL=INFO -e MY_KEEP=1 ascend-vllm:latest",
    );
    expect(plan.fixedCommand).toContain("--my-extra-flag=abc");
    expect(plan.fixedCommand).toContain("&& echo done");
    expect(plan.fixedCommand).not.toContain("CUDA_VISIBLE_DEVICES");
    expect(plan.fixedCommand).not.toContain("VLLM_ASCEND_ENABLE_MLAPO");

    // Idempotent & clean re-check
    const recheck = runSingleConfigDoctor(plan.fixedCommand, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.30.0",
    });
    expect(recheck.findings.some((f) => f.id === "env-wrong-visibility-var")).toBe(false);
    expect(recheck.findings.some((f) => f.id === "env-debug-logging-latency")).toBe(false);
    expect(recheck.findings.some((f) => f.id === "d5-retired-ascend-env-var")).toBe(false);
    expect(planSafeSingleDoctorFix(recheck).hasChanges).toBe(false);
  });

  it("preserves && chains and trailing commands when rewriting preamble exports", () => {
    const cmd =
      "echo boot && export VLLM_ASCEND_ENABLE_MLAPO=0 && export CUDA_VISIBLE_DEVICES=0,1 && export VLLM_LOGGING_LEVEL=DEBUG && vllm serve /models/Qwen3-8B -tp 2 --keep-custom 99 && echo done";

    const report = runSingleConfigDoctor(cmd, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.30.0",
    });
    const plan = planSafeSingleDoctorFix(report);

    expect(plan.hasChanges).toBe(true);
    expect(plan.changes.map((c) => c.id)).toEqual([
      "fix-rename-cuda-visible-devices",
      "fix-strip-retired-envs",
      "fix-debug-logging-to-info",
    ]);
    expect(plan.fixedCommand).toContain(
      "echo boot && export ASCEND_RT_VISIBLE_DEVICES=0,1 && export VLLM_LOGGING_LEVEL=INFO &&",
    );
    expect(plan.fixedCommand).toContain("--keep-custom 99");
    expect(plan.fixedCommand).toContain("&& echo done");
    expect(plan.fixedCommand).not.toContain("CUDA_VISIBLE_DEVICES");
    expect(plan.fixedCommand).not.toContain("VLLM_ASCEND_ENABLE_MLAPO");

    const recheck = runSingleConfigDoctor(plan.fixedCommand, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.30.0",
    });
    expect(planSafeSingleDoctorFix(recheck).hasChanges).toBe(false);
  });

  it("clears recompute_scheduler_enable on P node in PD mode without mutating manual TP/PP architectural mismatches", () => {
    const pdPitfall = PD_DOCTOR_PRESETS[0]!;
    const pdReport = runPdConfigDoctor(pdPitfall.prefillCommand, pdPitfall.decodeCommand, {
      hardwareFamily: pdPitfall.hardwareFamily,
      decodeHardwareFamily: pdPitfall.decodeHardwareFamily,
      version: pdPitfall.version,
    });
    const pdPlan = planSafePdDoctorFix(pdReport);

    expect(pdPlan.hasChanges).toBe(true);
    expect(pdPlan.prefill.hasChanges).toBe(true);
    expect(pdPlan.decode.hasChanges).toBe(false);
    expect(pdPlan.changes.map((c) => c.id)).toEqual(["fix-clear-p-node-recompute-scheduler"]);
    expect(pdPlan.prefill.fixedCommand).not.toContain("recompute_scheduler_enable");
    expect(pdPlan.prefill.fixedCommand).toContain("--tensor-parallel-size 4");
    expect(pdPlan.prefill.fixedCommand).toContain("MooncakeConnectorV1");
    // Decode command untouched byte-for-byte
    expect(pdPlan.decode.fixedCommand).toBe(pdPitfall.decodeCommand);

    // Architectural errors (TP_P=4 vs TP_D=3, PP_D=2) remain untouched for manual decision
    const afterPd = runPdConfigDoctor(pdPlan.prefill.fixedCommand, pdPlan.decode.fixedCommand, {
      hardwareFamily: pdPitfall.hardwareFamily,
      decodeHardwareFamily: pdPitfall.decodeHardwareFamily,
      version: pdPitfall.version,
    });
    expect(afterPd.prefill.findings.some((f) => f.id === "d4-recompute-scheduler-p-node-disable")).toBe(
      false,
    );
    expect(afterPd.errors.some((f) => f.id === "d4-mooncake-tp-p-divisible-tp-d")).toBe(true);
    expect(afterPd.errors.some((f) => f.id === "d4-mooncake-decode-pp-eq-1")).toBe(true);
    expect(planSafePdDoctorFix(afterPd).hasChanges).toBe(false);
  });

  it("does NOT modify commands when no deterministic [C] fix applies and preserves exact undo round-trip", () => {
    const healthyCmd = [
      "export ASCEND_RT_VISIBLE_DEVICES=0",
      "vllm serve /models/Qwen3-8B \\",
      "  --served-model-name qwen3-8b \\",
      "  --gpu-memory-utilization 0.90 \\",
      '  --compilation-config \'{"cudagraph_mode":"FULL_DECODE_ONLY"}\'',
    ].join("\n");

    const report = runSingleConfigDoctor(healthyCmd, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.30.0",
    });
    const plan = planSafeSingleDoctorFix(report);
    expect(plan.hasChanges).toBe(false);
    expect(plan.fixedCommand).toBe(healthyCmd);
    expect(plan.diffLines).toEqual([]);
  });

  it("skips renaming CUDA_VISIBLE_DEVICES or dropping retired env if referenced via $VAR in command", () => {
    const cmd = [
      "export CUDA_VISIBLE_DEVICES=0,1",
      "export VLLM_ASCEND_ENABLE_NZ=1",
      'vllm serve /models/Qwen3-8B --served-model-name "m-$CUDA_VISIBLE_DEVICES-$VLLM_ASCEND_ENABLE_NZ" -tp 2',
    ].join("\n");

    const report = runSingleConfigDoctor(cmd, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.30.0",
    });
    const plan = planSafeSingleDoctorFix(report);
    expect(plan.hasChanges).toBe(false);
    expect(plan.fixedCommand).toBe(cmd);
  });

  it("never forces --dtype float16 on 310P when GLM-5.3 KDA BF16 conflict is present", () => {
    const cmd = "export ASCEND_RT_VISIBLE_DEVICES=0\nvllm serve /models/GLM-5.3-Flash --dtype bfloat16";
    const report = runSingleConfigDoctor(cmd, {
      mode: "full",
      hardwareFamily: "310P",
      version: "v0.30.0",
      modelTraitOverride: { modelType: "glm5_next_moe", hasKda: true },
    });
    const plan = planSafeSingleDoctorFix(report);
    expect(plan.changes.some((c) => c.id === "fix-310p-add-dtype-float16")).toBe(false);
  });

  it("computes concise before/after diff lines accurately", () => {
    const diff = computeCommandDiff(
      "line1\nexport CUDA_VISIBLE_DEVICES=0\nline3\nline4\nline5",
      "line1\nexport ASCEND_RT_VISIBLE_DEVICES=0\nline3\nline4\nline5",
    );
    expect(diff.some((d) => d.kind === "del" && d.text === "export CUDA_VISIBLE_DEVICES=0")).toBe(true);
    expect(diff.some((d) => d.kind === "add" && d.text === "export ASCEND_RT_VISIBLE_DEVICES=0")).toBe(true);
    expect(computeCommandDiff("same", "same")).toEqual([]);
  });

  it("P1-1: migrates retired env values into --additional-config instead of inverting user intent", () => {
    const cmd = [
      "export VLLM_ASCEND_ENABLE_MLAPO=0",
      "export VLLM_ASCEND_ENABLE_NZ=0",
      "export VLLM_ASCEND_ENABLE_FUSED_MC2=3",
      "export MSMONITOR_USE_DAEMON=1",
      "export VLLM_ASCEND_FUSION_OP_TRANSPOSE_KV_CACHE_BY_BLOCK=1",
      "export VLLM_ASCEND_KVPOOL_RANGE_DEBUG=1",
      "export VLLM_ASCEND_ROPE_UB_SIZE_KB=64",
      "vllm serve /models/DeepSeek-V3 -tp 8",
    ].join("\n");

    const report = runSingleConfigDoctor(cmd, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.34.0",
    });
    const plan = planSafeSingleDoctorFix(report);

    expect(plan.hasChanges).toBe(true);
    expect(plan.fixedCommand).not.toContain("VLLM_ASCEND_ENABLE_MLAPO");
    expect(plan.fixedCommand).not.toContain("VLLM_ASCEND_ENABLE_NZ");
    expect(plan.fixedCommand).not.toContain("VLLM_ASCEND_ENABLE_FUSED_MC2");
    expect(plan.fixedCommand).not.toContain("MSMONITOR_USE_DAEMON");
    expect(plan.fixedCommand).not.toContain("VLLM_ASCEND_FUSION_OP_TRANSPOSE_KV_CACHE_BY_BLOCK");
    expect(plan.fixedCommand).not.toContain("VLLM_ASCEND_KVPOOL_RANGE_DEBUG");
    expect(plan.fixedCommand).not.toContain("VLLM_ASCEND_ROPE_UB_SIZE_KB");
    expect(plan.fixedCommand).toContain('"enable_mlapo":false');
    expect(plan.fixedCommand).toContain('"weight_nz_mode":0');
    expect(plan.fixedCommand).toContain('"enable_fused_mc2":3');
    expect(plan.fixedCommand).toContain('"msmonitor_use_daemon":true');
    expect(plan.fixedCommand).toContain('"enable_transpose_kv_cache_by_block":true');
    expect(plan.fixedCommand).toContain('"kv_pool_range_debug":true');

    // Re-check is clean & idempotent
    const after = runSingleConfigDoctor(plan.fixedCommand, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.34.0",
    });
    expect(after.findings.some((f) => f.id === "d5-retired-ascend-env-var")).toBe(false);
    expect(planSafeSingleDoctorFix(after).hasChanges).toBe(false);

    // DYNAMIC_EPLB=1 without --enable-eplb must NOT be silently stripped
    const dynEplbCmd =
      "export DYNAMIC_EPLB=1\nvllm serve /models/Qwen3-30B-A3B -tp 4 --enable-expert-parallel";
    const dynReport = runSingleConfigDoctor(dynEplbCmd, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.34.0",
    });
    const dynPlan = planSafeSingleDoctorFix(dynReport);
    expect(dynPlan.fixedCommand).toContain("DYNAMIC_EPLB=1");
  });

  it("P1-2: preserves broken or $VAR-templated --additional-config JSON and aborts on unterminated quotes", () => {
    // 1. $VAR inside --additional-config JSON must never be overwritten by JSON-mutating fixes
    const templatedJsonCmd =
      'vllm serve /models/Qwen3-0.6B --dtype float16 --additional-config "{\\"weight_nz_mode\\": $NZ}" --additional-config.ascend_compilation_config.enable_npugraph_ex true';
    const brokenJsonReport = runSingleConfigDoctor(templatedJsonCmd, {
      mode: "full",
      hardwareFamily: "310P",
      version: "v0.30.0",
    });
    const brokenJsonPlan = planSafeSingleDoctorFix(brokenJsonReport);
    expect(brokenJsonPlan.hasChanges).toBe(false);
    expect(brokenJsonPlan.fixedCommand).toBe(templatedJsonCmd);

    // 2. Non-JSON fixes (e.g. CUDA_VISIBLE_DEVICES rename) may still run while broken --additional-config stays byte-preserved
    const mixedCmd =
      'export CUDA_VISIBLE_DEVICES=0\nexport VLLM_ASCEND_ENABLE_MLAPO=0\nvllm serve /models/Qwen3-0.6B --dtype float16 --additional-config "{\\"weight_nz_mode\\": $NZ}"';
    const mixedReport = runSingleConfigDoctor(mixedCmd, {
      mode: "full",
      hardwareFamily: "310P",
      version: "v0.30.0",
    });
    const mixedPlan = planSafeSingleDoctorFix(mixedReport);
    expect(mixedPlan.hasChanges).toBe(true);
    expect(mixedPlan.changes.map((c) => c.id)).toEqual(["fix-rename-cuda-visible-devices"]);
    expect(mixedPlan.fixedCommand).toContain("ASCEND_RT_VISIBLE_DEVICES=0");
    expect(mixedPlan.fixedCommand).toContain("VLLM_ASCEND_ENABLE_MLAPO=0");
    expect(mixedPlan.fixedCommand).toContain("$NZ");

    // 3. Unterminated quote returns strict noOp
    const unterminatedCmd =
      'export CUDA_VISIBLE_DEVICES=0\nvllm serve /models/Qwen3-8B --served-model-name "unterminated';
    const unterminatedReport = runSingleConfigDoctor(unterminatedCmd, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.30.0",
    });
    const unterminatedPlan = planSafeSingleDoctorFix(unterminatedReport);
    expect(unterminatedPlan.hasChanges).toBe(false);
    expect(unterminatedPlan.fixedCommand).toBe(unterminatedCmd);
  });
});
