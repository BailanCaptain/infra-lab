import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "../../../modelspec/deployCalculator";
import { projectDeployment } from "../../../modelspec/workbenchPlacement";
import { evaluateColocatedPhysics } from "../../latencyPhysics";
import { parseAisBenchCsv } from "../aisBenchImport";
import { buildMeasurementContext, readMeasurement, reconcile } from "../aisBenchReconcile";
import { deployPackTar } from "../deployPackTar";
import { GLM52_CHALLENGE_ID } from "../glm52ChallengePreset";
import { restoreExperiment, saveExperiment } from "../workbenchExperiment";
import { runtimeJobs } from "../workbenchRuntime";
import { DEPLOYMENT_DEFAULTS, DUAL_DECODE, defaultRuntimeLoad } from "../workbenchSnapshots";
import { evaluateWorkbenchDeployment, parseWorkbenchScript } from "../workbenchTrace";
import { resolveCapability } from "../workloadSweepEngine";

function unpackTar(tar: Uint8Array): Map<string, string> {
  const read = (i: number, len: number) =>
    new TextDecoder().decode(tar.slice(i, i + len)).replace(/\0.*$/s, "");
  const files = new Map<string, string>();
  for (let i = 0; i < tar.length - 1024; ) {
    const name = read(i, 100);
    const size = parseInt(read(i + 124, 12), 8);
    files.set(name, read(i + 512, size));
    i += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

describe("Domain B Wave B1/B2 Core Regressions", () => {
  it("B1.2: PD non-MooncakeV1 connectors evaluate cleanly without pullBoundary crash and serialize real kv_connector", () => {
    for (const kvConnector of ["MooncakeLayerwiseConnector", "NixlConnector"] as const) {
      const report = evaluateWorkbenchDeployment({
        model: { presetId: GLM52_CHALLENGE_ID },
        overrides: {
          ...DEPLOYMENT_DEFAULTS,
          ...DUAL_DECODE,
          kvConnector,
        },
      });
      expect(report.canBoot).toBe(true);
      expect(report.pdBoundaryChecks.length).toBe(report.jobs.length);
      expect(report.canSimulateLive).toBe(false);
      expect(report.blockerKind).toBe("unsupported-clock");
      expect(report.blockerHeadline).toContain(kvConnector);

      const saved = saveExperiment(report, { presetId: GLM52_CHALLENGE_ID }, defaultRuntimeLoad("pd"));
      const restored = restoreExperiment(JSON.parse(saved));
      expect(restored.overrides.kvConnector).toBe(kvConnector);

      const files = unpackTar(deployPackTar(report));
      const motor = JSON.parse(files.get("motor/user_config.json")!);
      expect(motor.motor_engine_prefill_config.engine_config.kv_transfer_config.kv_connector).toBe(
        kvConnector,
      );
      expect(motor.motor_engine_decode_config.engine_config.kv_transfer_config.kv_connector).toBe(
        kvConnector,
      );
    }
  });

  it("B1.5: totalDeviceGiB=60.96 preserves true gpuMemoryUtilization and (1-u) reserve; u=1.0 clamps cleanly to 0.99", () => {
    const visibleReport = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "mixed",
        cardId: "a2-64g",
        tpSize: 1,
        gpuMemoryUtilization: 0.9,
        totalDeviceGiB: 60.96,
      },
    });
    expect(visibleReport.effectiveConfig.gpuMemoryUtilization).toBeCloseTo(0.9, 4);
    expect(visibleReport.effectiveConfig.totalDeviceGiB).toBeCloseTo(60.96, 4);
    expect(visibleReport.hardware.hbmGiB).toBeCloseTo(60.96, 2);
    expect(visibleReport.hardware.ranks[0]!.unbudgetedReserveGiB).toBeCloseTo(60.96 * 0.1, 2);

    const clampedReport = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "mixed",
        cardId: "a2-64g",
        tpSize: 1,
        gpuMemoryUtilization: 1.0,
      },
    });
    expect(clampedReport.effectiveConfig.gpuMemoryUtilization).toBeCloseTo(0.99, 4);
    expect(clampedReport.findings.some((f) => f.title.includes("0.99"))).toBe(true);
    const files = unpackTar(deployPackTar(clampedReport));
    expect(files.get("launch/A01.sh")).toContain("--gpu-memory-utilization 0.99");
  });

  it("B1.3: ascendSupport attaches matrix verdict, keeps capacity estimate, and blocks tar export on unsupported matrix combos", () => {
    const report = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-30b-a3b" },
      overrides: {
        topology: "pd",
        version: "v0.34.0",
        cardId: "310p-24g",
        weightPrecision: "w8a8sc_310p",
        tpSize: 2,
        enableEp: false,
        maxModelLen: 4096,
      },
    });
    expect(report.ascendSupport?.primary?.unsupported).toBe(true);
    expect(report.hardware.ranks.length).toBeGreaterThan(0);
    expect(report.findings.some((f) => f.title.includes("官方支持矩阵"))).toBe(true);
    expect(() => deployPackTar(report)).toThrow(/官方支持矩阵/);
  });

  it("B1.3: parseWorkbenchScript warns on unmodeled path precision suffixes like -W8A16", () => {
    const audit = parseWorkbenchScript("vllm serve /models/Qwen3-32B-W8A16 --tensor-parallel-size 4");
    expect(audit.precisionHint).toBeUndefined();
    expect(audit.warnings.some((w) => w.includes("W8A16"))).toBe(true);
  });

  it("B1.9: chooseDefaultPlacement finds physically fitting placement on non-A3 cards instead of falling back to OOM TP=1", () => {
    const report = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-30b-a3b" },
      overrides: {
        topology: "mixed",
        cardId: "a2-32g",
        weightPrecision: "bf16",
      },
    });
    expect(report.effectiveConfig.tpSize).toBeGreaterThan(1);
    expect(report.canBoot).toBe(true);
  });

  it("B1.6: latencyPhysics models PP stages serially for single-request TTFT and uses rankMemoryBudget for HBM ratio", () => {
    const common = {
      model: "Qwen3-8B",
      cardId: "a2-64g" as const,
      version: "v0.34.0" as const,
      weightPrecision: "bf16" as const,
      tpSize: 1,
      maxModelLen: 8192,
      maxNumBatchedTokens: 2048,
      maxNumSeqs: 32,
    };
    const pp1Plan = evaluateDeployPlan({ ...common, ppSize: 1 });
    const pp2Plan = evaluateDeployPlan({ ...common, ppSize: 2 });
    const pp1 = evaluateColocatedPhysics({
      plan: pp1Plan,
      replicaCount: 1,
      concurrency: 1,
      inputLen: 1024,
      outputLen: 64,
      cardsPerNode: 8,
    });
    const pp2 = evaluateColocatedPhysics({
      plan: pp2Plan,
      replicaCount: 1,
      concurrency: 1,
      inputLen: 1024,
      outputLen: 64,
      cardsPerNode: 8,
    });
    // Single-request serial latency across PP=2 must not be faster than PP=1
    expect(pp2.estimatedTtftMs).toBeGreaterThanOrEqual(pp1.estimatedTtftMs);
    expect(pp2.estimatedTpotMs).toBeGreaterThanOrEqual(pp1.estimatedTpotMs);

    // 310P workspace is accounted in rankMemoryBudget
    const duoPlan = evaluateDeployPlan({
      model: "Qwen3-8B",
      cardId: "310p-24g",
      version: "v0.34.0",
      weightPrecision: "w8a8sc_310p",
      tpSize: 2,
      maxModelLen: 4096,
      maxNumBatchedTokens: 1024,
      maxNumSeqs: 16,
    });
    const duoMetrics = evaluateColocatedPhysics({
      plan: duoPlan,
      replicaCount: 1,
      concurrency: 4,
      inputLen: 512,
      outputLen: 64,
      cardsPerNode: 8,
    });
    expect(duoMetrics.hbmUtilizationRatio).toBeGreaterThan(0.5);
  });

  it("B1.6: runtimeJobs respects asymmetric prefillMaxLength and optional preserveArrivals", () => {
    const jobs = runtimeJobs(8192, undefined, { prefillMaxLength: 2048 });
    expect(jobs.every((j) => j.input + 1 <= 2048 && j.input + j.output <= 8192)).toBe(true);
    const custom = runtimeJobs(
      8192,
      [
        { arrivalMs: 125.5, input: 512, output: 64 },
        { arrivalMs: 400, input: 256, output: 32 },
      ],
      { preserveArrivals: true },
    );
    expect(custom[0]!.arrivalMs).toBe(125.5);
    expect(custom[1]!.arrivalMs).toBe(400);
  });

  it("B1.7: AISBench CSV normalizes (%) ratios and partitions multi-stage total vs steady rows", () => {
    const csv = [
      "Performance Parameters,Stage,Unit,Average,P95,Value,N",
      "TTFT,total,ms,1200,2400,,72",
      "Success Rate (%),total,%,90,,90,72",
      "TTFT,steady,ms,900,1500,,40",
      "Success Rate (%),steady,%,100,,100,40",
    ].join("\n");
    const parsed = parseAisBenchCsv(csv, { sourceKey: "multi.csv" });
    expect(parsed.importedReport.stage).toBe("total");
    expect(parsed.importedReport.sampleRows.TTFT.cells.P95.value).toBe(2400);
    expect(parsed.importedReport.totals.SuccessRate.scalar.value).toBeCloseTo(0.9, 4);
    expect(parsed.warnings.some((w) => w.includes("多个统计阶段"))).toBe(true);
  });

  it("B1.7: AISBench reconcile fingerprint catches cardId, version, and totalDeviceGiB drift", () => {
    const load = defaultRuntimeLoad("mixed");
    const a = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { topology: "mixed", cardId: "a2-64g", version: "v0.34.0", tpSize: 1, totalDeviceGiB: 64 },
    });
    const b = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "mixed",
        cardId: "a2-64g",
        version: "main",
        tpSize: 1,
        totalDeviceGiB: 60.96,
      },
    });
    const ctxA = buildMeasurementContext(a, load);
    const ctxB = buildMeasurementContext(b, load);
    expect(ctxA.fingerprint).not.toBe(ctxB.fingerprint);

    const measured = readMeasurement(
      JSON.stringify({
        model: a.model.displayName,
        topology: "mixed",
        card_id: "a3-die64g",
        version: "main",
        total_device_gib: 60.96,
        boundary: "client",
        quantile: "linear",
        calculator: "default_perf",
        concurrency: load.concurrency,
        summary: { TTFT: { Avg: 100 } },
      }),
      "meta.json",
      ctxA,
    );
    expect(measured.issues.some((x) => x.includes("硬件卡型"))).toBe(true);
    expect(measured.issues.some((x) => x.includes("版本"))).toBe(true);
    expect(measured.issues.some((x) => x.includes("可见显存"))).toBe(true);

    const rec = reconcile(measured.report, measured, ctxB);
    expect(rec.issues.some((x) => x.includes("部署配置"))).toBe(true);
  });

  it("Review P1 #1: unbound weightRevision blocks tar export and explicit empty-string unbind overrides model.weightRevision", () => {
    const unknownRev = "deadbeef00000000000000000000000000000000";
    const unbound = evaluateWorkbenchDeployment({
      model: { presetId: "glm-5-3-flash", weightRevision: unknownRev },
      overrides: {
        topology: "mixed",
        cardId: "a3-die64g",
        tpSize: 8,
        enableEp: true,
        weightPrecision: "w8a8_dynamic",
        maxModelLen: 8192,
        weightRevision: unknownRev,
      },
    });
    expect(unbound.effectiveConfig.weightRevision).toBe(unknownRev);
    expect(unbound.model.weightRevision).toBeUndefined();
    expect(() => deployPackTar(unbound)).toThrow(/ModelSlim/);

    // Explicit unbind (`weightRevision: ""`) overrides `model.weightRevision` and survives save/restore
    const realRev = "9e55cbc8e2b19e20c63b08b916d2582f25a22504";
    const cleared = evaluateWorkbenchDeployment({
      model: { presetId: "glm-5-3-flash", weightRevision: realRev },
      overrides: {
        topology: "mixed",
        cardId: "a3-die64g",
        tpSize: 8,
        enableEp: true,
        weightPrecision: "w8a8_dynamic",
        maxModelLen: 8192,
        weightRevision: "",
      },
    });
    expect(cleared.effectiveConfig.weightRevision).toBeUndefined();
    expect(cleared.model.weightRevision).toBeUndefined();
    expect(cleared.model.quantSource).toBe("uniform-estimate");
    const saved = saveExperiment(
      cleared,
      { presetId: "glm-5-3-flash", weightRevision: realRev },
      defaultRuntimeLoad("mixed"),
    );
    const restored = restoreExperiment(JSON.parse(saved));
    expect(restored.model.weightRevision).toBeUndefined();
    expect(restored.overrides.weightRevision).toBeUndefined();
  });

  it("Review P1 #2/#3: -W8A16, --kv-cache-dtype fp8, and exportBlockReasons survive saveExperiment/restoreExperiment and block deployPackTar", () => {
    const w8a16Audit = parseWorkbenchScript("vllm serve /models/Qwen3-32B-W8A16 --tensor-parallel-size 4");
    expect(w8a16Audit.unmodeledParams.some((p) => p.name === "weight-precision-tag")).toBe(true);

    const fp8Report = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      scriptText: "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2 --kv-cache-dtype fp8",
      overrides: { topology: "mixed", tpSize: 2, version: "v0.34.0" },
    });
    expect(() => deployPackTar(fp8Report)).toThrow();
    const savedFp8 = saveExperiment(fp8Report, { presetId: "qwen3-8b" }, defaultRuntimeLoad("mixed"));
    const restoredFp8 = restoreExperiment(JSON.parse(savedFp8));
    expect(restoredFp8.overrides.exportBlockReasons?.length).toBeGreaterThan(0);
    const reEvalFp8 = evaluateWorkbenchDeployment(restoredFp8);
    expect(() => deployPackTar(reEvalFp8)).toThrow(/部署包导出受阻/);
  });

  it("Review P2 #4: ascendSupport().unsupported preserves capacity breakdown but gates canSimulateLive=false & blocked capability", () => {
    const rep = evaluateWorkbenchDeployment({
      model: { presetId: "glm-5-3-flash" },
      overrides: {
        topology: "mixed",
        cardId: "a3-die64g",
        tpSize: 16,
        enableEp: true,
        weightPrecision: "w8a8_dynamic",
        cudagraphMode: "FULL",
        version: "v0.34.0",
        maxModelLen: 8192,
      },
    });
    expect(rep.ascendSupport?.primary?.unsupported).toBe(true);
    expect(rep.hardware.ranks.length).toBe(16);
    expect(rep.canSimulateLive).toBe(false);
    expect(rep.recommendedAction.kind).not.toBe("enter-live");
    expect(projectDeployment(rep).capability?.kind).toBe("blocked");
    expect(resolveCapability(rep, { kind: "closed", concurrency: 4 }).kind).toBe("blocked");
    expect(() => deployPackTar(rep)).toThrow(/官方支持矩阵/);
  });

  it("Review P2 #8: normalized runtimeJobs fingerprint matches between Act 01 ExperimentMenu and Act 02 runtime deployment", () => {
    const load = defaultRuntimeLoad("mixed");
    const act1 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { topology: "mixed", cardId: "a3-die64g", tpSize: 2, maxModelLen: 8192 },
    });
    const rtJobs = runtimeJobs(8192);
    const act2 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { topology: "mixed", cardId: "a3-die64g", tpSize: 2, maxModelLen: 8192 },
      jobs: rtJobs,
    });
    const ctxAct1 = buildMeasurementContext(act1, load, rtJobs);
    const ctxAct2 = buildMeasurementContext(act2, load);
    expect(ctxAct1.fingerprint).toBe(ctxAct2.fingerprint);
  });
});

describe("Ascend scheduler and runner constraints", () => {
  const axis = { kind: "closed", concurrency: 4 } as const;
  const model = { presetId: "qwen3-8b" };
  const serve = "vllm serve Qwen/Qwen3-8B --max-model-len 8192";
  const scheduler = (batch: boolean) =>
    ` --additional-config '{"scheduler_config":{"short_request_first_config":{"enabled":true},"batch_job_sched_config":{"enabled":${batch}}}}'`;

  it.each(["v0.34.0", "main"] as const)("checks SRF at deployment and sweep on %s", (version) => {
    for (const [option, batch, reason] of [
      ["--scheduling-policy priority", false, "FCFS"],
      ["", true, "batch_job_sched_config"],
      [`--kv-transfer-config '{"kv_role":"kv_consumer"}'`, false, "kv_consumer"],
    ] as const) {
      const report = evaluateWorkbenchDeployment({
        model,
        scriptText: serve + scheduler(batch) + " " + option,
        overrides: { version },
      });
      expect(report.canBoot).toBe(false);
      expect(report.blockerKind).toBe("boot-config");
      expect(report.blockerHeadline).toContain(reason);
      const cap = resolveCapability(report, axis);
      expect(cap.kind).toBe("blocked");
      expect(cap.reasons).toContain(report.blockerHeadline);
    }
    for (const role of ["kv_producer", "kv_both"]) {
      const scriptText =
        serve + scheduler(false) + ` --scheduling-policy fcfs --kv-transfer-config '{"kv_role":"${role}"}'`;
      const report = evaluateWorkbenchDeployment({ model, scriptText, overrides: { version } });
      expect(report.effectiveConfig.shortRequestFirst?.enabled).toBe(true);
      expect(report.canBoot).toBe(true);
      expect(resolveCapability(report, axis).kind).not.toBe("blocked");
    }
  });

  it("resolves top-level scheduler fallbacks and gives nested config precedence", () => {
    const legacy = {
      short_request_first_config: { enabled: true },
      batch_job_sched_config: { enabled: true },
    };
    const fromConfig = (config: object) =>
      evaluateWorkbenchDeployment({
        model,
        scriptText: `${serve} --additional-config '${JSON.stringify(config)}'`,
      });
    expect(fromConfig(legacy).blockerHeadline).toContain("batch_job_sched_config");
    const disabled = fromConfig({
      ...legacy,
      scheduler_config: { short_request_first_config: { enabled: false } },
    });
    expect(disabled.canBoot).toBe(true);
    expect(disabled.effectiveConfig.shortRequestFirst?.enabled).toBe(false);
    expect(resolveCapability(disabled, axis).kind).not.toBe("blocked");
  });

  it.each(["0", "1"])("flags legacy runner=%s accurately and retains the modeled HiF8 KV dtype", (value) => {
    const audit = parseWorkbenchScript(
      `export VLLM_USE_V2_MODEL_RUNNER=${value}\n${serve} --kv-cache-dtype hif8`,
    );
    expect(audit.warnings.join(" ")).toMatch(/VLLM_USE_V2_MODEL_RUNNER.*v0.34.0.*MRV2/);
    if (value === "0") {
      expect(audit.warnings.join(" ")).toContain("ValueError");
    } else {
      expect(audit.warnings.join(" ")).toContain("已冗余");
    }
    expect(audit.warnings.join(" ")).not.toMatch(/hif8.*KV.*auto/);
    expect(audit.extractedOverrides.useV2ModelRunner).toBeUndefined();
    expect(audit.extractedOverrides.kvCacheDtype).toBe("hif8");
  });

  it("omits the runner toggle from every pack file and SRF from decode", () => {
    const report = evaluateWorkbenchDeployment({
      model: { presetId: GLM52_CHALLENGE_ID },
      overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE, shortRequestFirst: { enabled: true } },
    });
    for (const useV2ModelRunner of [false, true]) {
      const files = unpackTar(
        deployPackTar({ ...report, effectiveConfig: { ...report.effectiveConfig, useV2ModelRunner } }),
      );
      expect([...files.values()].join(" ")).not.toContain("VLLM_USE_V2_MODEL_RUNNER");
      const motor = JSON.parse(files.get("motor/user_config.json")!);
      expect(
        motor.motor_engine_prefill_config.engine_config.additional_config.scheduler_config
          .short_request_first_config.enabled,
      ).toBe(true);
      expect(
        motor.motor_engine_decode_config.engine_config.additional_config?.scheduler_config
          ?.short_request_first_config,
      ).toBeUndefined();
    }
  });

  it("extracts explicit 950PR SKU in parseWorkbenchScript and blocks analytical-only KV formats in deployPackTar", () => {
    const prAudit = parseWorkbenchScript("vllm serve /950PR/GLM-5.3-Flash -tp 4 --enable-expert-parallel");
    expect(prAudit.extractedOverrides.cardId).toBe("950pr-128g");
    const prReport = evaluateWorkbenchDeployment({
      model: { presetId: "glm-5-3-flash" },
      scriptText: "vllm serve /950PR/GLM-5.3-Flash -tp 4 --enable-expert-parallel",
    });
    expect(prReport.effectiveConfig.cardId).toBe("950pr-128g");
    expect(prReport.ascendSupport?.primary?.state).toBe("unverified");

    for (const kvCacheDtype of ["hif8", "mxfp4"] as const) {
      const gqaAnalytical = evaluateWorkbenchDeployment({
        model: { presetId: "qwen3-8b" },
        scriptText: "vllm serve Qwen/Qwen3-8B --max-model-len 8192",
        overrides: { cardId: "950pr-128g", weightPrecision: "bf16", kvCacheDtype, maxModelLen: 8192 },
      });
      expect(gqaAnalytical.canBoot).toBe(true);
      expect(() => deployPackTar(gqaAnalytical)).toThrow(/部署包导出受阻/);
    }

    const validSparseHif8 = evaluateWorkbenchDeployment({
      model: { presetId: "glm-5-3-flash" },
      scriptText: "vllm serve zai-org/GLM-5.3-Flash -tp 4 --enable-expert-parallel --quantization ascend",
      overrides: {
        cardId: "950dt-128g",
        weightPrecision: "w8a8_dynamic",
        kvCacheDtype: "hif8",
        tpSize: 4,
        enableEp: true,
        maxModelLen: 8192,
      },
    });
    expect(validSparseHif8.canBoot).toBe(true);
    const hif8Files = unpackTar(deployPackTar(validSparseHif8));
    expect([...hif8Files.values()].join("\n")).toContain("--kv-cache-dtype hif8");

    const blockedPcpHif8 = evaluateWorkbenchDeployment({
      model: { presetId: "glm-5-3-flash" },
      scriptText: "vllm serve zai-org/GLM-5.3-Flash -tp 4 --enable-expert-parallel --quantization ascend",
      overrides: {
        cardId: "950dt-128g",
        weightPrecision: "w8a8_dynamic",
        kvCacheDtype: "hif8",
        tpSize: 4,
        pcpSize: 2,
        enableEp: true,
        maxModelLen: 8192,
      },
    });
    expect(() => deployPackTar(blockedPcpHif8)).toThrow(/部署包导出受阻/);
  });
});
