import { describe, expect, it } from "vitest";
import { parseAisBenchJson } from "../aisBenchImport";
import { buildMeasurementContext, readMeasurement, reconcile } from "../aisBenchReconcile";
import { buildRoleServeCommand, deployPackTar } from "../deployPackTar";
import { GLM52_BASELINE_SCRIPT, GLM52_CHALLENGE_ID } from "../glm52ChallengePreset";
import { restoreExperiment, saveExperiment } from "../workbenchExperiment";
import { runtimeFacts, runtimeJobs } from "../workbenchRuntime";
import { DEPLOYMENT_DEFAULTS, DUAL_DECODE, defaultRuntimeLoad } from "../workbenchSnapshots";
import {
  evaluateWorkbenchDeployment,
  runWorkbenchSimulation,
  type WorkbenchDeploymentReport,
} from "../workbenchTrace";
import { getOrBuildWorkbenchV2Ledger } from "../workbenchV2Ledger";
import { classifyPdHandoffWaitAt, createPlayableSourceFromLedger } from "../workbenchV2Query";

function unpackTar(tar: Uint8Array): Map<string, string> {
  const read = (i: number, len: number) =>
    new TextDecoder().decode(tar.slice(i, i + len)).replace(/\0.*$/s, "");
  const files = new Map<string, string>();
  expect(tar.length % 512).toBe(0);
  for (let i = 0; i < tar.length - 1024; ) {
    const name = read(i, 100);
    const size = parseInt(read(i + 124, 12), 8);
    expect(read(i + 257, 6)).toBe("ustar");
    files.set(name, read(i + 512, size));
    i += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

describe("P1-5 & P2-7 · deployPackTar 完整保留生效参数与跨机 PP/TP 导出", () => {
  const glmModel = { presetId: GLM52_CHALLENGE_ID };

  it("开启 EPLB + 16 冗余专家后，launch/*.sh 与 motor/user_config.json 包含 EPLB 参数且与默认包不同", () => {
    const baseReport = evaluateWorkbenchDeployment({
      model: glmModel,
      scriptText: GLM52_BASELINE_SCRIPT,
      overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE },
    });
    const eplbReport = evaluateWorkbenchDeployment({
      model: glmModel,
      scriptText: GLM52_BASELINE_SCRIPT,
      overrides: {
        ...DEPLOYMENT_DEFAULTS,
        ...DUAL_DECODE,
        enableEplb: true,
        numRedundantExperts: 16,
      },
    });

    const baseFiles = unpackTar(deployPackTar(baseReport));
    const eplbFiles = unpackTar(deployPackTar(eplbReport));

    const baseCap = JSON.parse(baseFiles.get("verification/expected-capacity.json")!);
    const eplbCap = JSON.parse(eplbFiles.get("verification/expected-capacity.json")!);
    expect(eplbCap.instances[0].blocks).toBeLessThan(baseCap.instances[0].blocks);

    const baseMotor = baseFiles.get("motor/user_config.json")!;
    const eplbMotor = eplbFiles.get("motor/user_config.json")!;
    expect(eplbMotor).not.toBe(baseMotor);

    const eplbMotorObj = JSON.parse(eplbMotor);
    expect(eplbMotorObj.motor_engine_prefill_config.engine_config.enable_eplb).toBe(true);
    expect(eplbMotorObj.motor_engine_prefill_config.engine_config.eplb_config).toEqual({
      num_redundant_experts: 16,
    });
    expect(eplbMotorObj.motor_engine_decode_config.engine_config.enable_eplb).toBe(true);
    expect(eplbMotorObj.motor_engine_decode_config.engine_config.eplb_config).toEqual({
      num_redundant_experts: 16,
    });

    const baseScript = baseFiles.get("launch/D01.sh")!;
    const eplbScript = eplbFiles.get("launch/D01.sh")!;
    expect(eplbScript).not.toBe(baseScript);
    expect(eplbScript).toContain("--enable-eplb");
    expect(eplbScript).toContain(`--eplb-config '{"num_redundant_experts":16}'`);
  });

  it("完整序列化 cudagraphMode、weightNzMode、speculativeConfig、dynamicEplb 与 allowLongMaxModelLen", () => {
    const base = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: {
        ...DEPLOYMENT_DEFAULTS,
        ...DUAL_DECODE,
        cudagraphMode: "PIECEWISE",
        enforceEager: false,
        maxCudagraphCaptureSize: 512,
        weightNzMode: 2,
        enableEplb: true,
        numRedundantExperts: 16,
      },
    });
    const extendedReport = {
      ...base,
      effectiveConfig: {
        ...base.effectiveConfig,
        dynamicEplb: true,
        allowLongMaxModelLen: true,
        numSpecTokens: 2,
        speculativeConfig: { method: "mtp", num_speculative_tokens: 2 },
      },
    } as WorkbenchDeploymentReport;

    const files = unpackTar(deployPackTar(extendedReport));
    const motor = JSON.parse(files.get("motor/user_config.json")!);
    const env = JSON.parse(files.get("motor/env.json")!);
    const d01 = files.get("launch/D01.sh")!;

    expect(motor.motor_engine_decode_config.engine_config.compilation_config).toEqual({
      cudagraph_mode: "PIECEWISE",
      max_cudagraph_capture_size: 512,
    });
    expect(motor.motor_engine_decode_config.engine_config.additional_config).toMatchObject({
      weight_nz_mode: 2,
    });
    expect(motor.motor_engine_decode_config.engine_config.eplb_config).toEqual({
      num_redundant_experts: 16,
      dynamic_eplb: true,
    });
    expect(motor.motor_engine_decode_config.engine_config.speculative_config).toEqual({
      method: "mtp",
      num_speculative_tokens: 2,
    });
    expect(env.motor_engine_decode_env.VLLM_ALLOW_LONG_MAX_MODEL_LEN).toBe("1");

    expect(d01).toContain("export VLLM_ALLOW_LONG_MAX_MODEL_LEN=1");
    expect(d01).toContain(
      `--compilation-config '{"cudagraph_mode":"PIECEWISE","max_cudagraph_capture_size":512}'`,
    );
    expect(d01).toContain(`--speculative-config '{"method":"mtp","num_speculative_tokens":2}'`);
    expect(d01).toContain(`--eplb-config '{"num_redundant_experts":16,"dynamic_eplb":true}'`);
    expect(d01).toContain(`--additional-config '{"weight_nz_mode":2}'`);
  });

  it("存在未知实验覆盖或不可安全序列化的 speculativeConfig 时，明确抛出中文错误阻止导出", () => {
    const base = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE },
    });
    const withUnknown = {
      ...base,
      effectiveConfig: {
        ...base.effectiveConfig,
        untrackedExperimentalKnob: true,
      },
    } as unknown as WorkbenchDeploymentReport;
    expect(() => deployPackTar(withUnknown)).toThrow(/无法安全序列化.*untrackedExperimentalKnob/);

    const withUnsafeSpec = {
      ...base,
      effectiveConfig: {
        ...base.effectiveConfig,
        speculativeConfig: { model: "/etc/passwd; rm -rf /" },
      },
    } as unknown as WorkbenchDeploymentReport;
    expect(() => deployPackTar(withUnsafeSpec)).toThrow(/speculative_config/);
  });

  it("P2-7 · Qwen3-8B TP8·PP4·DP1 跨 2 机（32 Die）合法跨机 PP 拓扑成功导出不抛错", () => {
    const report = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "mixed",
        cardId: "a3-die64g",
        tpSize: 8,
        ppSize: 4,
        dpSize: 1,
        instanceCount: 1,
      },
    });
    expect(report.canBoot).toBe(true);
    expect(report.roles[0]?.nodesPerInstance).toBe(2);
    expect(report.roles[0]?.dpSize).toBe(1);

    const files = unpackTar(deployPackTar(report));
    const motor = JSON.parse(files.get("motor/user_config.json")!);
    expect(motor.motor_deploy_config.single_hybrid_instance_pod_num).toBe(2);
    expect(motor.motor_deploy_config.hybrid_pod_npu_num).toBe(16);
    expect(motor.motor_engine_union_config.engine_config.distributed_executor_backend).toBe("ray");

    const node0 = files.get("launch/A01-node0.sh")!;
    const node1 = files.get("launch/A01-node1.sh")!;
    expect(node0).toContain("--tensor-parallel-size 8");
    expect(node0).toContain("--pipeline-parallel-size 4");
    expect(node0).toContain("--distributed-executor-backend ray");
    expect(node0).not.toContain("--data-parallel-size-local");
    expect(node1).toContain("ray start --block");
    expect(node1).toContain(`'{"NPU":16}'`);

    const cmd = buildRoleServeCommand(report, report.roles[0]!);
    expect(cmd).toContain("vllm serve /mnt/weight/model");
    expect(cmd).toContain("--pipeline-parallel-size 4");
  });

  it("P1-5 端到端：真实 scriptText 导入 → 容量计划 → save/restoreExperiment → deployPackTar 全链路一致", () => {
    const scriptText = [
      "export VLLM_ALLOW_LONG_MAX_MODEL_LEN=1",
      "export HCCL_BUFFSIZE=200",
      "vllm serve /models/GLM-5.2-W8A8 \\",
      "  --tensor-parallel-size 16 \\",
      "  --enable-expert-parallel \\",
      "  --enable-eplb \\",
      `  --eplb-config '{"num_redundant_experts":16,"dynamic_eplb":true}' \\`,
      `  --speculative-config '{"method":"mtp","num_speculative_tokens":2}' \\`,
      "  --max-model-len 8192 \\",
      "  --max-num-batched-tokens 4096 \\",
      "  --max-num-seqs 32 \\",
      "  --gpu-memory-utilization 0.90 \\",
      "  --no-enable-prefix-caching",
    ].join("\n");

    const baseNoSpecScript = scriptText.replace(
      `  --speculative-config '{"method":"mtp","num_speculative_tokens":2}' \\\n`,
      "",
    );

    const report = evaluateWorkbenchDeployment({
      model: glmModel,
      scriptText,
      overrides: { topology: "mixed", instanceCount: 1 },
    });
    const baseNoSpecReport = evaluateWorkbenchDeployment({
      model: glmModel,
      scriptText: baseNoSpecScript,
      overrides: { topology: "mixed", instanceCount: 1 },
    });

    expect(report.canBoot).toBe(true);
    expect(report.unmodeledScriptParams).toEqual([]);
    expect(report.primaryPlan.inputSummary.numSpecTokens).toBe(2);
    expect(report.primaryPlan.inputSummary.allowLongMaxModelLen).toBe(true);
    expect(report.effectiveConfig.numSpecTokens).toBe(2);
    expect(report.effectiveConfig.allowLongMaxModelLen).toBe(true);
    expect(report.effectiveConfig.dynamicEplb).toBe(true);
    expect(report.effectiveConfig.numRedundantExperts).toBe(16);
    expect(baseNoSpecReport.primaryPlan.inputSummary.numSpecTokens).toBe(0);

    // saveExperiment + restoreExperiment preserves all extended fields without throwing
    const saved = saveExperiment(report, glmModel, defaultRuntimeLoad("mixed"));
    const restoredSelection = restoreExperiment(JSON.parse(saved));
    const restoredReport = evaluateWorkbenchDeployment(restoredSelection);
    expect(restoredReport.canBoot).toBe(true);
    expect(restoredReport.primaryPlan.inputSummary.numSpecTokens).toBe(2);
    expect(restoredReport.effectiveConfig.allowLongMaxModelLen).toBe(true);
    expect(restoredReport.effectiveConfig.dynamicEplb).toBe(true);
    expect(restoredReport.effectiveConfig.speculativeConfig).toEqual({
      method: "mtp",
      num_speculative_tokens: 2,
    });

    const files = unpackTar(deployPackTar(report));
    const restoredFiles = unpackTar(deployPackTar(restoredReport));
    const baseFiles = unpackTar(deployPackTar(baseNoSpecReport));

    const a01 = files.get("launch/A01.sh")!;
    const motor = JSON.parse(files.get("motor/user_config.json")!);
    const env = JSON.parse(files.get("motor/env.json")!);
    const cap = JSON.parse(files.get("verification/expected-capacity.json")!);
    const baseCap = JSON.parse(baseFiles.get("verification/expected-capacity.json")!);

    expect(a01).toContain("export VLLM_ALLOW_LONG_MAX_MODEL_LEN=1");
    expect(a01).toContain(`--speculative-config '{"method":"mtp","num_speculative_tokens":2}'`);
    expect(a01).toContain(`--eplb-config '{"num_redundant_experts":16,"dynamic_eplb":true}'`);
    expect(motor.motor_engine_union_config.engine_config.speculative_config).toEqual({
      method: "mtp",
      num_speculative_tokens: 2,
    });
    expect(motor.motor_engine_union_config.engine_config.eplb_config).toEqual({
      num_redundant_experts: 16,
      dynamic_eplb: true,
    });
    expect(env.motor_engine_union_env.VLLM_ALLOW_LONG_MAX_MODEL_LEN).toBe("1");
    expect(cap.instances[0].blocks).toBe(report.roles[0]!.usableBlocksPerLane);
    expect(cap.ranks[0].weightGiB).toBeGreaterThan(baseCap.ranks[0].weightGiB);
    expect(restoredFiles.get("launch/A01.sh")).toBe(a01);
    expect(restoredFiles.get("motor/user_config.json")).toBe(files.get("motor/user_config.json"));
    expect(restoredFiles.get("motor/env.json")).toBe(files.get("motor/env.json"));
  });

  it("P1-5 反例：脚本含未建模执行参数时，report 显式标记且 deployPackTar 阻止生成不一致部署包", () => {
    const scriptWithUnmodeled = [
      "vllm serve /models/GLM-5.2-W8A8 \\",
      "  --tensor-parallel-size 16 \\",
      "  --enable-expert-parallel \\",
      "  --max-model-len 8192 \\",
      "  --max-num-batched-tokens 4096 \\",
      "  --max-num-seqs 32 \\",
      "  --gpu-memory-utilization 0.90 \\",
      "  --async-scheduling",
    ].join("\n");
    const report = evaluateWorkbenchDeployment({
      model: glmModel,
      scriptText: scriptWithUnmodeled,
      overrides: { topology: "mixed", instanceCount: 1 },
    });
    expect(report.canBoot).toBe(true);
    expect(report.unmodeledScriptParams).toContain("--async-scheduling");
    expect(() => deployPackTar(report)).toThrow(/尚未纳入建模.*--async-scheduling/);
  });

  it("P2-1 · 省略 pdGatewayPolicy 的合法 P/D 实验恢复后统一为单一策略，仿真/UI/导出完全一致", () => {
    const base = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE },
    });
    const raw = JSON.parse(saveExperiment(base, glmModel, defaultRuntimeLoad("pd")));
    delete raw.overrides.pdGatewayPolicy;

    const restored = restoreExperiment(raw);
    expect(restored.overrides.pdGatewayPolicy).toBe("motor-kv-aware");

    const evaluated = evaluateWorkbenchDeployment(restored);
    expect(evaluated.effectiveConfig.pdGatewayPolicy).toBe("motor-kv-aware");

    const files = unpackTar(deployPackTar(evaluated));
    const motor = JSON.parse(files.get("motor/user_config.json")!);
    expect(motor.motor_coordinator_config.scheduler_config).toEqual({
      prefill_scheduler_type: "load_balance",
      decode_scheduler_type: "load_balance",
    });
  });
});

describe("P1-6 · AISBench 对账绑定完整部署拓扑指纹", () => {
  const glmModel = { presetId: GLM52_CHALLENGE_ID };
  const load = defaultRuntimeLoad("pd");

  it("静态跨机 EP32 导入后切入双实例 EP16 对账，必触发拓扑不一致告警且 relativeDeltaPct 置 null", () => {
    const staticReport = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: DEPLOYMENT_DEFAULTS,
    });
    const liveReport = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE },
    });

    const staticCtx = buildMeasurementContext(staticReport, load);
    const liveCtx = buildMeasurementContext(liveReport, load);
    expect(staticCtx.fingerprint).toBeTruthy();
    expect(liveCtx.fingerprint).toBeTruthy();
    expect(staticCtx.fingerprint).not.toBe(liveCtx.fingerprint);

    const measuredRaw = JSON.stringify({
      calculator: "default_perf",
      model: "GLM-5.2",
      topology: "pd",
      boundary: "client",
      quantile: "linear",
      concurrency: 32,
      summary: { TTFT: { Avg: 2000, N: 72 }, TPOT: { Avg: 40, N: 72 } },
    });
    const simRaw = JSON.stringify({
      calculator: "default_perf",
      model: "GLM-5.2",
      topology: "pd",
      boundary: "client",
      quantile: "linear",
      concurrency: 32,
      summary: { TTFT: { Avg: 2200, N: 72 }, TPOT: { Avg: 44, N: 72 } },
    });

    const importedAtStatic = readMeasurement(measuredRaw, "real-ep32.json", staticCtx, true);
    const simAtLive = readMeasurement(simRaw, "sim-ep16.json", liveCtx, true);

    const mismatched = reconcile(simAtLive.report, importedAtStatic, liveCtx);
    expect(mismatched.issues.some((x) => x.includes("Decode 1×跨机 DP2·TP16·EP32"))).toBe(true);
    expect(mismatched.issues.some((x) => x.includes("Decode 2×单机 DP1·TP16·EP16"))).toBe(true);
    expect(mismatched.rows.length).toBeGreaterThan(0);
    expect(mismatched.rows.every((r) => r.relativeDeltaPct === null)).toBe(true);

    // Same deployment fingerprint at live stage -> exact percentage delta computed normally
    const importedAtLive = readMeasurement(measuredRaw, "real-ep16.json", liveCtx, true);
    const matched = reconcile(simAtLive.report, importedAtLive, liveCtx);
    expect(matched.issues).toEqual([]);
    expect(matched.rows.find((r) => r.metric === "TTFT")?.relativeDeltaPct).toBeCloseTo(10, 6);
  });

  it("JSON metadata 显式声明的 tp_size/ep_size/dp_size/pp_size/precision/max_model_len/max_num_batched_tokens 冲突时写入 issues", () => {
    const liveReport = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE },
    });
    const liveCtx = buildMeasurementContext(liveReport, load);

    const conflicting = readMeasurement(
      JSON.stringify({
        metadata: {
          calculator: "default_perf",
          model: "GLM-5.2",
          topology: "pd",
          boundary: "client",
          quantile: "linear",
          concurrency: 32,
          tp_size: 8,
          ep_size: 32,
          dp_size: 2,
          pp_size: 4,
          precision: "bf16",
          max_model_len: 65536,
          max_num_batched_tokens: 16384,
        },
        summary: { TTFT: { Avg: 2000 } },
      }),
      "mismatch-meta.json",
      liveCtx,
      true,
    );

    expect(conflicting.issues.some((i) => i.includes("TP 8"))).toBe(true);
    expect(conflicting.issues.some((i) => i.includes("EP 32"))).toBe(true);
    expect(conflicting.issues.some((i) => i.includes("DP 2"))).toBe(true);
    expect(conflicting.issues.some((i) => i.includes("PP 4"))).toBe(true);
    expect(conflicting.issues.some((i) => i.includes("权重精度 bf16"))).toBe(true);
    expect(conflicting.issues.some((i) => i.includes("max_model_len 65536"))).toBe(true);
    expect(conflicting.issues.some((i) => i.includes("max_num_batched_tokens 16384"))).toBe(true);
  });

  it("P1-6 反例一：导入文件显式声明不同实例数/节点数/席位、单一 max_num_seqs 冲突或跨角色拼凑时，必出 issues 且 relativeDeltaPct 置 null", () => {
    const liveReport = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE },
    });
    const liveCtx = buildMeasurementContext(liveReport, load);
    const sim = readMeasurement(
      JSON.stringify({
        calculator: "default_perf",
        model: "GLM-5.2",
        topology: "pd",
        boundary: "client",
        quantile: "linear",
        concurrency: 32,
        summary: { TTFT: { Avg: 5827.27, N: 72 }, TPOT: { Avg: 40, N: 72 } },
      }),
      "sim.json",
      liveCtx,
      true,
    );

    // 1) Report counterexample: decode 1×2-node 16 slots vs actual 2×1-node 10 slots
    const decodeMismatch = readMeasurement(
      JSON.stringify({
        calculator: "default_perf",
        model: "GLM-5.2",
        topology: "pd",
        boundary: "client",
        quantile: "linear",
        concurrency: 32,
        role: "decode",
        instance_count: 1,
        nodes_per_instance: 2,
        max_num_seqs: 16,
        summary: { TTFT: { Avg: 2000, N: 72 } },
      }),
      "decode-mismatch.json",
      liveCtx,
      true,
    );
    expect(decodeMismatch.issues.some((i) => i.includes("instance_count 1"))).toBe(true);
    expect(decodeMismatch.issues.some((i) => i.includes("nodes_per_instance 2"))).toBe(true);
    expect(decodeMismatch.issues.some((i) => i.includes("max_num_seqs 16"))).toBe(true);
    const rec1 = reconcile(sim.report, decodeMismatch, liveCtx);
    expect(rec1.issues.length).toBeGreaterThanOrEqual(3);
    expect(rec1.rows.every((r) => r.relativeDeltaPct === null)).toBe(true);

    // 2) Single conflicting max_num_seqs: 16 (no role field)
    const seqsOnly = readMeasurement(
      JSON.stringify({
        calculator: "default_perf",
        model: "GLM-5.2",
        topology: "pd",
        boundary: "client",
        quantile: "linear",
        concurrency: 32,
        max_num_seqs: 16,
        summary: { TTFT: { Avg: 2000, N: 72 } },
      }),
      "seqs-only.json",
      liveCtx,
      true,
    );
    expect(seqsOnly.issues.some((i) => i.includes("max_num_seqs 16"))).toBe(true);
    const rec2 = reconcile(sim.report, seqsOnly, liveCtx);
    expect(rec2.rows.every((r) => r.relativeDeltaPct === null)).toBe(true);

    // 3) Cross-role cherry-picking: Prefill has instance_count=3, Decode has max_num_seqs=10
    const crossRole = readMeasurement(
      JSON.stringify({
        calculator: "default_perf",
        model: "GLM-5.2",
        topology: "pd",
        boundary: "client",
        quantile: "linear",
        concurrency: 32,
        instance_count: 3,
        max_num_seqs: 10,
        summary: { TTFT: { Avg: 2000, N: 72 } },
      }),
      "cross-role.json",
      liveCtx,
      true,
    );
    expect(crossRole.issues.some((i) => i.includes("整体匹配"))).toBe(true);
    expect(reconcile(sim.report, crossRole, liveCtx).rows.every((r) => r.relativeDeltaPct === null)).toBe(
      true,
    );

    // 4) block_size / kv_cache_dtype / gpu_memory_utilization / gateway_policy mismatch
    const envMismatch = readMeasurement(
      JSON.stringify({
        calculator: "default_perf",
        model: "GLM-5.2",
        topology: "pd",
        boundary: "client",
        quantile: "linear",
        concurrency: 32,
        block_size: 256,
        kv_cache_dtype: "int8",
        gpu_memory_utilization: 0.8,
        gateway_policy: "round_robin",
        summary: { TTFT: { Avg: 2000, N: 72 } },
      }),
      "env-mismatch.json",
      liveCtx,
      true,
    );
    expect(envMismatch.issues.some((i) => i.includes("block_size 256"))).toBe(true);
    expect(envMismatch.issues.some((i) => i.includes("KV 缓存类型 int8"))).toBe(true);
    expect(envMismatch.issues.some((i) => i.includes("gpu_memory_utilization 0.8"))).toBe(true);
    expect(envMismatch.issues.some((i) => i.includes("网关策略 round_robin"))).toBe(true);
  });

  it("P1-6 反例二：EPLB+16、Block Size 256、pdGatewayApiReplicas、cudagraphMode 变更均生成不同部署指纹且网关副本写入 Motor 包", () => {
    const baseReport = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE },
    });
    const eplbReport = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE, enableEplb: true, numRedundantExperts: 16 },
    });
    const block256Report = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE, blockSize: 256 },
    });
    const replicasReport = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE, pdGatewayApiReplicas: 4 },
    });
    const cgReport = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE, cudagraphMode: "PIECEWISE" },
    });

    const fps = [baseReport, eplbReport, block256Report, replicasReport, cgReport].map(
      (r) => buildMeasurementContext(r, load).fingerprint,
    );
    expect(new Set(fps).size).toBe(5);

    const baseMotor = JSON.parse(unpackTar(deployPackTar(baseReport)).get("motor/user_config.json")!);
    const repMotor = JSON.parse(unpackTar(deployPackTar(replicasReport)).get("motor/user_config.json")!);
    expect(repMotor.motor_coordinator_config.api_replicas).toBe(4);
    expect(repMotor).not.toEqual(baseMotor);
  });

  it("P2-B · 混部 C=24 在 32.65s 上一拍为混批时，lastPureDecode 仅返回真实全 decode 步而非混批上一拍", async () => {
    const dep = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: { ...DEPLOYMENT_DEFAULTS, topology: "mixed", instanceCount: 1 },
      jobs: runtimeJobs(32768),
    });
    const run = await runWorkbenchSimulation(dep, { clientConcurrency: 24 });
    const src = createPlayableSourceFromLedger(getOrBuildWorkbenchV2Ledger(run));
    const fact = runtimeFacts(src, 32650);
    const lane = fact.lanes[0]!;
    expect(lane.step).not.toBeNull();
    expect(lane.previous).not.toBeNull();
    // Confirm previous step at 32.65s is indeed a mixed step (contains non-decode members)
    expect(lane.previous!.members.some((m) => m.phase !== "decode")).toBe(true);
    // Unconditionally assert lastPureDecode is present and strictly an earlier all-decode step
    expect(lane.lastPureDecode).not.toBeNull();
    expect(lane.lastPureDecode!.members.length).toBeGreaterThan(0);
    expect(lane.lastPureDecode!.members.every((m) => m.phase === "decode")).toBe(true);
    expect(lane.lastPureDecode!.stepIndex).toBeLessThan(lane.previous!.stepIndex);
  });

  it("P2-A · Decode 显存比例 0.81 紧预算下 KV 块不足阻塞交接，等待归因纯 KV 而非满槽", async () => {
    const dep = evaluateWorkbenchDeployment({
      model: glmModel,
      overrides: {
        ...DEPLOYMENT_DEFAULTS,
        ...DUAL_DECODE,
        decodeGpuMemoryUtilization: 0.81,
        allowTightBudgetConditional: true,
      },
      jobs: runtimeJobs(32768),
    });
    expect(dep.canSimulateLive).toBe(true);
    const run = await runWorkbenchSimulation(dep, { clientConcurrency: 32 });
    const src = createPlayableSourceFromLedger(getOrBuildWorkbenchV2Ledger(run));
    const fact = runtimeFacts(src, 14493);
    const waitingHandoffs = fact.lanes
      .filter((l) => l.ld.role === "prefill")
      .flatMap((l) => l.handoffs.filter((h) => h.transferStartMs === null || h.transferStartMs > fact.t));
    expect(waitingHandoffs.length).toBeGreaterThan(0);
    const kvOnly = waitingHandoffs.some((h) => {
      const ws = classifyPdHandoffWaitAt(src, h.reqId, fact.t);
      return Boolean(
        ws && ws.kind !== "link-busy" && ws.reasons.includes("kv") && !ws.reasons.includes("sequence"),
      );
    });
    expect(kvOnly).toBe(true);
  });
});

describe("P1-7 · AISBench 空明细不覆盖有效汇总 & 对象带单位 Duration 解析", () => {
  const ctx = { model: "GLM-5.2", topology: "pd", load: defaultRuntimeLoad("pd") };

  it("details: [{}] 保留 summary.TTFT.Avg = 2000，不计为成功样本，不生成空 derivedReport 覆盖汇总", () => {
    const payload = JSON.stringify({
      summary: { TTFT: { Avg: 2000 } },
      details: [{}],
    });
    const parsed = parseAisBenchJson(payload, { sourceKey: "empty-details.json" });
    expect(parsed.rawSamples).toBeNull();
    expect(parsed.derivedReport).toBeNull();
    expect(parsed.importedReport.sampleRows.TTFT.cells.Avg.value).toBe(2000);
    expect(parsed.importedReport.totals.SuccessRate.scalar.value).toBeNull();
    expect(parsed.warnings.some((w) => w.includes("忽略 1 条"))).toBe(true);

    const measured = readMeasurement(payload, "empty-details.json", ctx, true);
    expect(measured.report.sampleRows.TTFT.cells.Avg.value).toBe(2000);
    expect(measured.report.totals.SuccessRate.scalar.value).toBeNull();
  });

  it("Duration: { value: 60000, unit: 'ms' } 正确按 ms 转秒解析为 60 秒（durationMs = 60000）", () => {
    const payload = JSON.stringify({
      summary: {
        TTFT: { Avg: 1500 },
        Duration: { value: 60000, unit: "ms" },
      },
    });
    const parsed = parseAisBenchJson(payload, { sourceKey: "duration-ms.json" });
    expect(parsed.importedReport.totals.Duration.scalar.value).toBeCloseTo(60, 9);
    expect(parsed.importedReport.window.durationMs).toBeCloseTo(60000, 9);
  });

  it("部分明细缺失 TTFT 时，readMeasurement 对齐保留原 summary.TTFT.Avg 保底", () => {
    const payload = JSON.stringify({
      summary: { TTFT: { Avg: 2000 } },
      details: [{ reqId: 0, sentMs: 0, endMs: 1200, inputTokens: 128, outputTokens: 16 }],
    });
    const measured = readMeasurement(payload, "partial-details.json", ctx, true);
    expect(measured.report.sampleRows.E2EL.cells.Avg.value).toBeCloseTo(1200, 6);
    expect(measured.report.sampleRows.TTFT.cells.Avg.value).toBe(2000);
  });
});
