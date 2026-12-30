import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { runSingleConfigDoctor } from "../../../sim/doctor/configDoctor";
import { evaluateKnobRecipe } from "../../../sim/knobs/knobConflictEngine";
import { DEFAULT_SANDBOX_CONTEXT } from "../../../sim/knobs/types";
import { buildRoleServeCommand, deployPackTar } from "../../../sim/pareto/a3/deployPackTar";
import {
  buildPoolPatch,
  buildSmartXpydPatch,
  buildSyncDecodeFromPrefillPatch,
} from "../../../sim/pareto/a3/pdPoolConfig";
import { DEPLOYMENT_DEFAULTS, defaultRuntimeLoad } from "../../../sim/pareto/a3/workbenchSnapshots";
import { evaluateWorkbenchDeployment } from "../../../sim/pareto/a3/workbenchTrace";
import { computeSweepConfigKey } from "../../../sim/pareto/a3/workloadSweepEngine";
import { buildChartExportContext } from "../../../viz2d/workbench/v2/export/chartRegistry";
import { resolveExportRooflineDataset } from "../../../viz2d/workbench/v2/export/exportRooflineData";
import { resolveExportSweepDataset } from "../../../viz2d/workbench/v2/export/exportSweepData";
import { serializeHbmCompositionSvg } from "../../../viz2d/workbench/v2/export/hbmCompositionSvg";
import { buildOfflineEngineeringReportHtml } from "../../../viz2d/workbench/v2/export/offlineHtmlReport";
import {
  resolveExportParetoDataset,
  serializeParetoFrontierSvg,
} from "../../../viz2d/workbench/v2/export/paretoSvg";
import { buildParetoDataset } from "../../../viz2d/workbench/v2/paretoGeometry";
import { encodeDoctorCommandParam } from "../quickDoctorLink";
import { InferenceWorkbench } from "./InferenceWorkbench";
import { matchPresetFromScriptArg, resolveWorkbenchUrlSnapshot } from "./v25/shell/urlSnapshotResolver";
import { buildIsolatedPoolPatch, listWorkbenchModelPresets } from "./workbenchDeployBridge";

function extractTarTextMap(bytes: Uint8Array): Map<string, string> {
  const dec = new TextDecoder();
  const out = new Map<string, string>();
  let offset = 0;
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const name = dec.decode(header.subarray(0, 100)).replace(/\0.*$/, "");
    const sizeStr = dec.decode(header.subarray(124, 136)).replace(/\0.*$/, "").trim();
    const size = Number.parseInt(sizeStr || "0", 8);
    offset += 512;
    if (name) {
      out.set(name, dec.decode(bytes.subarray(offset, offset + size)));
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return out;
}

function renderWorkbenchSsr(url: string): string {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[url]}>
      <InferenceWorkbench />
    </MemoryRouter>,
  );
}

describe("Workbench Audit Fixes (P1-01..P1-04, P2-01..P2-10, P2-18..P2-19, P3-01..P3-02)", () => {
  const presets = listWorkbenchModelPresets();

  it("P1-01: propagates live Roofline & Pareto extras (unit/SLO/refCard) into SVG and Offline HTML", () => {
    const modelInput = { presetId: "qwen3-30b-a3b" } as const;
    const report = evaluateWorkbenchDeployment({
      model: modelInput,
      overrides: {
        ...DEPLOYMENT_DEFAULTS,
        topology: "pd",
        cardId: "a2-64g",
        tpSize: 4,
        dpSize: 1,
        enableEp: true,
        decodeCardId: "a2-64g",
        decodeTpSize: 4,
        decodeDpSize: 1,
        decodeEnableEp: true,
        prefillInstances: 1,
        decodeInstances: 1,
        maxModelLen: 8192,
      },
    });
    const load = defaultRuntimeLoad("pd");
    const liveRoofline = resolveExportRooflineDataset(report, load).dataset;
    const livePareto = buildParetoDataset({
      inputs: [
        {
          side: "A",
          slotValue: 1,
          slotLabel: "C=1",
          summary: { outputTokPerSec: 120, tpotP95Ms: 18, ttftP95Ms: 220, goodputReqPerSec: 0.4 },
          hardware: { chips: 8, dies: 8 },
          canBoot: true,
          sloMet: true,
        },
        {
          side: "A",
          slotValue: 8,
          slotLabel: "C=8",
          summary: { outputTokPerSec: 640, tpotP95Ms: 24, ttftP95Ms: 310, goodputReqPerSec: 1.8 },
          hardware: { chips: 8, dies: 8 },
          selected: true,
          canBoot: true,
          sloMet: true,
        },
        {
          side: "A",
          slotValue: 64,
          slotLabel: "C=64",
          summary: { outputTokPerSec: 1200, tpotP95Ms: 95, ttftP95Ms: 900, goodputReqPerSec: 0 },
          hardware: { chips: 8, dies: 8 },
          canBoot: true,
          sloMet: false,
        },
        {
          side: "A",
          slotValue: 128,
          slotLabel: "C=128",
          summary: { outputTokPerSec: 1500, tpotP95Ms: 18, ttftP95Ms: 200, goodputReqPerSec: 2.0 },
          hardware: { chips: 8, dies: 8 },
          canBoot: false,
          sloMet: true,
        },
      ],
      sloTpotMs: 35,
      unit: "die",
    });
    expect(livePareto.pointsA.find((p) => p.slotValue === 64)?.feasible).toBe(false);
    expect(livePareto.pointsA.find((p) => p.slotValue === 128)?.feasible).toBe(false);
    expect(livePareto.kneePoint?.slotValue).toBe(8);

    const extras = {
      rooflineDataset: liveRoofline,
      referenceCardId: "a3-die64g",
      paretoDataset: livePareto,
      paretoUnit: "die",
      paretoSloTpotMs: 35,
    } as const;
    const ctx = buildChartExportContext({ report, load, extras });
    const sweep = resolveExportSweepDataset(report, load);
    const paretoResolved = resolveExportParetoDataset(report, load, sweep, { extras });
    expect(paretoResolved.dataset.unit).toBe("die");
    expect(paretoResolved.dataset.sloTpotMs).toBe(35);
    const paretoSvg = serializeParetoFrontierSvg(ctx, paretoResolved, sweep);
    expect(paretoSvg).toContain("tok/s/Die");
    expect(paretoSvg).toContain("35");

    const html = buildOfflineEngineeringReportHtml({
      modelInput,
      report,
      load,
      extras,
    });
    expect(html).toContain("tok/s/Die");
    expect(html).toContain("A3");
  });

  it("P1-02 & P1-03: standalone dcmd materializes CLI defaults and isolates Decode visible devices from Prefill", () => {
    const pcmd = encodeDoctorCommandParam(
      "ASCEND_RT_VISIBLE_DEVICES=0,1 vllm serve Qwen/Qwen3-30B-A3B -tp 2 --enable-expert-parallel --enforce-eager",
    );
    const dcmd = encodeDoctorCommandParam("vllm serve Qwen/Qwen3-30B-A3B");
    const snap = resolveWorkbenchUrlSnapshot(
      new URLSearchParams(`pcmd=${pcmd}&dcmd=${dcmd}&hw=A2&dhw=A2`),
      presets,
    );
    expect(snap.parseError).toBeNull();
    expect(snap.overridesA.visibleDevices).toEqual([0, 1]);
    expect(snap.overridesA.decodeVisibleDevices).toEqual([]);
    expect(snap.overridesA.decodeTpSize).toBe(1);
    expect(snap.overridesA.decodeEnableEp).toBe(false);
    expect(snap.overridesA.decodeEnforceEager).toBe(false);

    const report = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { ...snap.overridesA, version: "v0.34.0", maxModelLen: 8192 },
    });
    expect(report.canBoot).toBe(true);
    const decodeRole = report.roles.find((r) => r.role === "decode")!;
    const decodeCmd = buildRoleServeCommand(report, decodeRole);
    expect(decodeCmd).not.toContain("ASCEND_RT_VISIBLE_DEVICES=0,1");
    expect(decodeCmd).not.toContain("--enable-expert-parallel");
    expect(decodeCmd).not.toContain("--enforce-eager");
  });

  it("P1-04 & P2-01 & P2-02: dual hardware & mixed-precision PD export TAR with fp8 CLI flag and per-role weight paths", () => {
    const pcmd = encodeDoctorCommandParam("vllm serve Qwen/Qwen3-8B-W8A8 -tp 2 --quantization ascend");
    const dcmd = encodeDoctorCommandParam("vllm serve Qwen/Qwen3-8B -tp 2 --quantization fp8");
    const snap = resolveWorkbenchUrlSnapshot(
      new URLSearchParams(`pcmd=${pcmd}&dcmd=${dcmd}&hw=A2&dhw=A5`),
      presets,
    );
    expect(snap.parseError).toBeNull();
    expect(snap.overridesA.cardId).toBe("a2-64g");
    expect(snap.overridesA.decodeCardId).toBe("950dt-128g");
    expect(snap.overridesA.decodeWeightPrecision).toBe("fp8_block");
    expect(snap.overridesA.exportBlockReasons ?? []).toEqual([]);

    // Ambiguous --quantization ascend without precision suffix still fail-closes export
    const pAmbig = encodeDoctorCommandParam("vllm serve Qwen/Qwen3-8B -tp 2 --quantization ascend");
    const ambigSnap = resolveWorkbenchUrlSnapshot(
      new URLSearchParams(`pcmd=${pAmbig}&dcmd=${dcmd}&hw=A2&dhw=A5`),
      presets,
    );
    expect((ambigSnap.overridesA.exportBlockReasons ?? []).length).toBeGreaterThan(0);

    const report = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        version: "v0.34.0",
        cardId: "950dt-128g",
        weightPrecision: "bf16",
        tpSize: 1,
        dpSize: 1,
        prefillInstances: 1,
        decodeCardId: "950dt-128g",
        decodeWeightPrecision: "fp8_block",
        decodeTpSize: 1,
        decodeDpSize: 1,
        decodeInstances: 1,
        decodeTotalDeviceGiB: 114,
        maxModelLen: 8192,
      },
    });
    expect(report.canBoot).toBe(true);
    const files = extractTarTextMap(deployPackTar(report));
    const prefillId = report.roles.find((r) => r.role === "prefill")!.instanceIds[0]!;
    const decodeId = report.roles.find((r) => r.role === "decode")!.instanceIds[0]!;
    expect(files.get(`launch/${decodeId}.sh`)).toContain("--quantization fp8");
    expect(files.get(`launch/${decodeId}.sh`)).toContain("/mnt/weight/decode-model");
    expect(files.get(`launch/${prefillId}.sh`)).toContain("/mnt/weight/prefill-model");

    const cap = JSON.parse(files.get("verification/expected-capacity.json") ?? "{}");
    expect(cap.prefillPrecision).toBe("bf16");
    expect(cap.decodePrecision).toBe("fp8_block");
    expect(cap.decodeTotalDeviceGiB).toBe(114);
    expect(cap.roleWeightPaths).toEqual({
      prefill: "/mnt/weight/prefill-model",
      decode: "/mnt/weight/decode-model",
    });
  });

  it("P2-03..P2-08, P2-18..P2-19, P3-01..P3-02, WZ2 P3-07: report, HBM SVG, sweep gate, pdPoolConfig, OOM banner, Roofline & >=12px", () => {
    const heteroInput = { presetId: "qwen3-8b" } as const;
    const heteroPd = evaluateWorkbenchDeployment({
      model: heteroInput,
      overrides: {
        topology: "pd",
        version: "v0.34.0",
        cardId: "a2-64g",
        weightPrecision: "w8a8",
        tpSize: 2,
        dpSize: 1,
        blockSize: 128,
        gpuMemoryUtilization: 0.9,
        decodeCardId: "950pr-128g",
        decodeWeightPrecision: "w8a8_dynamic",
        decodeTpSize: 1,
        decodeDpSize: 1,
        decodeEnableEp: true,
        decodeGpuMemoryUtilization: 0.5,
        decodeTotalDeviceGiB: 114,
        prefillInstances: 1,
        decodeInstances: 1,
        maxModelLen: 8192,
      },
    });
    const load = defaultRuntimeLoad("pd");
    const ctx = buildChartExportContext({ report: heteroPd, load });
    const hbmSvg = serializeHbmCompositionSvg(ctx, heteroPd, load);
    expect(hbmSvg).toContain("W8A8");
    expect(hbmSvg).toContain("W8A8-Dyn");
    expect(hbmSvg).not.toContain("×EP");
    const tinySvgFonts = [...hbmSvg.matchAll(/font-size:\s*([0-9.]+)px/g)]
      .map((m) => Number(m[1]))
      .filter((px) => px < 12);
    expect(tinySvgFonts).toEqual([]);

    const html = buildOfflineEngineeringReportHtml({ modelInput: heteroInput, report: heteroPd, load });
    const tinyHtmlFonts = [...html.matchAll(/font-size:\s*([0-9.]+)px/g)]
      .map((m) => Number(m[1]))
      .filter((px) => px < 12);
    expect(tinyHtmlFonts).toEqual([]);
    expect(html).toContain("Decode");
    expect(html).toContain("950PR");

    // P2-07: pdPoolConfig clears incompatible decodeTotalDeviceGiB when syncing or switching to 64G card
    const synced = buildSyncDecodeFromPrefillPatch(heteroPd);
    expect(synced.decodeCardId).toBe("a2-64g");
    expect(synced.decodeTotalDeviceGiB).toBeUndefined();
    const cardSwitched = buildPoolPatch(heteroPd, "decode", { cardId: "a2-64g" });
    expect(cardSwitched.decodeTotalDeviceGiB).toBeUndefined();

    // P2-04 & P2-06: !canBoot report forces sloMet=false in sweep & DeploymentStage shows failing pool u (12%)
    const oomReport = evaluateWorkbenchDeployment({
      model: heteroInput,
      overrides: {
        topology: "pd",
        cardId: "a2-64g",
        tpSize: 2,
        gpuMemoryUtilization: 0.9,
        decodeCardId: "a2-64g",
        decodeTpSize: 1,
        decodeGpuMemoryUtilization: 0.12,
        maxModelLen: 8192,
      },
    });
    expect(oomReport.canBoot).toBe(false);
    const sweep = resolveExportSweepDataset(oomReport, load);
    expect(sweep.primary.points.every((p) => p.sloMet === false && p.outputTokPerSec === null)).toBe(true);
    const oomSsr = renderWorkbenchSsr(
      "/tools?preset=qwen3-8b&topology=pd&card=a2-64g&tp=2&u=0.9&d.card=a2-64g&d.tp=1&d.u=0.12&maxLen=8192",
    );
    expect(oomSsr).toContain("12%");

    // WZ2 P2-09 & P3-07: smart xPyD forwards EPLB and static w8a8 uses secondary BF16 ceiling for MoE experts
    const moeReport = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-30b-a3b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        weightPrecision: "w8a8",
        tpSize: 4,
        dpSize: 2,
        enableEp: true,
        enableEplb: true,
        dynamicEplb: true,
        numRedundantExperts: 16,
      },
    });
    expect(buildSmartXpydPatch(moeReport).topology).toBe("pd");
    const { dataset: roofDs } = resolveExportRooflineDataset(moeReport, load);
    expect(roofDs.ceiling.secondaryPeakTflops).toBeDefined();
    expect(roofDs.points.some((p) => p.title.includes("专家") || p.id.includes("expert"))).toBe(true);

    // P2-18: GLM-5.4 custom config keeps loop_prelude_layers & routed_expert_hidden_size in offline HTML snapshot
    const glm54ModelInput = {
      configJson: JSON.stringify({
        model_type: "glm_moe_dsa",
        num_hidden_layers: 78,
        loop_prelude_layers: 4,
        hidden_size: 6144,
        intermediate_size: 12288,
        routed_expert_hidden_size: 2048,
        num_attention_heads: 64,
        num_key_value_heads: 64,
        vocab_size: 154880,
        max_position_embeddings: 131072,
        n_routed_experts: 256,
        num_experts_per_tok: 8,
        moe_intermediate_size: 2048,
        kv_lora_rank: 512,
        qk_rope_head_dim: 64,
      }),
    } as const;
    const glm54Custom = evaluateWorkbenchDeployment({
      model: glm54ModelInput,
      overrides: { topology: "mixed", cardId: "a3-die64g", tpSize: 8, dpSize: 2, enableEp: true },
    });
    const glmHtml = buildOfflineEngineeringReportHtml({
      modelInput: glm54ModelInput,
      report: glm54Custom,
      load: defaultRuntimeLoad("mixed"),
    });
    expect(glmHtml).toContain("loop_prelude_layers");
    expect(glmHtml).toContain("routed_expert_hidden_size");
  });

  it("Codex review regressions (#3, #4, #6, #7, #12, #15, #19, #20): A5 SKU isolation, end-to-end FP8 dcmd TAR, hetero HBM/throughput, W8A8 MoE ceiling & releases/ provenance", () => {
    // #3: Decode 950PR stays 950pr-128g when Prefill is 950DT under hw=A5&dhw=A5
    const pDt = encodeDoctorCommandParam("vllm serve /950DT/Qwen3-8B -tp 2");
    const dPr = encodeDoctorCommandParam("vllm serve /950PR/Qwen3-8B -tp 2");
    const skuSnap = resolveWorkbenchUrlSnapshot(
      new URLSearchParams(`pcmd=${pDt}&dcmd=${dPr}&hw=A5&dhw=A5`),
      presets,
    );
    expect(skuSnap.parseError).toBeNull();
    expect(skuSnap.overridesA.cardId).toBe("950dt-128g");
    expect(skuSnap.overridesA.decodeCardId).toBe("950pr-128g");

    // #4 & #19: End-to-end URL parse -> evaluate -> deployPackTar honors --quantization fp8 on dcmd without hand-overriding
    const pW8 = encodeDoctorCommandParam("vllm serve Qwen/Qwen3-8B-W8A8");
    const dFp8 = encodeDoctorCommandParam("vllm serve Qwen/Qwen3-8B --quantization fp8");
    const fp8Snap = resolveWorkbenchUrlSnapshot(
      new URLSearchParams(`pcmd=${pW8}&dcmd=${dFp8}&hw=A5&dhw=A5`),
      presets,
    );
    expect(fp8Snap.overridesA.decodeWeightPrecision).toBe("fp8_block");
    const fp8Report = evaluateWorkbenchDeployment({
      model: fp8Snap.modelInput,
      scriptText: fp8Snap.scriptText,
      overrides: { ...fp8Snap.overridesA, version: "v0.34.0", maxModelLen: 8192 },
    });
    expect(fp8Report.canBoot).toBe(true);
    const tarFiles = extractTarTextMap(deployPackTar(fp8Report));
    const decodeId = fp8Report.roles.find((r) => r.role === "decode")!.instanceIds[0]!;
    expect(tarFiles.get(`launch/${decodeId}.sh`)).toContain("--quantization fp8");
    expect(tarFiles.get(`launch/${decodeId}.sh`)).toContain("/mnt/weight/decode-model");
    expect(tarFiles.get("verification/acceptance.md")).toContain("/mnt/weight/prefill-model");
    expect(tarFiles.get("verification/acceptance.md")).toContain("/mnt/weight/decode-model");

    // #7: Standalone dcmd does not inherit Prefill's maxNumSeqs / gpuMemoryUtilization / maxNumBatchedTokens
    const pSched = encodeDoctorCommandParam(
      "vllm serve Qwen/Qwen3-8B -tp 2 --max-num-seqs 32 --gpu-memory-utilization 0.65 --max-num-batched-tokens 2048",
    );
    const dBare = encodeDoctorCommandParam("vllm serve Qwen/Qwen3-8B");
    const schedSnap = resolveWorkbenchUrlSnapshot(
      new URLSearchParams(`pcmd=${pSched}&dcmd=${dBare}&hw=A2&dhw=A5`),
      presets,
    );
    expect(schedSnap.overridesA.decodeMaxNumSeqs).toBe(256);
    expect(schedSnap.overridesA.decodeGpuMemoryUtilization).toBe(0.9);
    expect(schedSnap.overridesA.decodeMaxNumBatchedTokens).toBe(8192);

    // #6: Editing Prefill totalDeviceGiB on hetero A2+950PR does not corrupt Decode HBM
    const heteroHbmReport = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a2-64g",
        totalDeviceGiB: 60,
        tpSize: 2,
        decodeCardId: "950pr-128g",
        decodeTpSize: 1,
        maxModelLen: 8192,
      },
    });
    const pPatch = buildPoolPatch(heteroHbmReport, "prefill", { totalDeviceGiB: 59 });
    expect(pPatch.totalDeviceGiB).toBe(59);
    expect(pPatch.decodeTotalDeviceGiB).toBeUndefined();

    // #12: Hetero P=A3 / D=A2 TP16 sweep throughput respects physical KV link ceiling (never 4000+ tok/s)
    const heteroLinkReport = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        tpSize: 16,
        dpSize: 1,
        prefillInstances: 1,
        decodeCardId: "a2-64g",
        decodeTpSize: 16,
        decodeDpSize: 1,
        decodeInstances: 1,
        maxModelLen: 8192,
      },
      jobs: Array.from({ length: 16 }, () => ({ arrivalMs: 0, input: 4096, output: 16 })),
    });
    const linkSweep = resolveExportSweepDataset(heteroLinkReport, {
      ...defaultRuntimeLoad("pd"),
      kind: "closed",
      concurrency: 128,
    });
    for (const pt of linkSweep.primary.points) {
      if (pt.outputTokPerSec !== null) {
        expect(pt.outputTokPerSec).toBeLessThan(1000);
      }
    }

    // #15: Static W8A8 MoE routed expert point uses secondary BF16 ceiling (<= 376 TFLOPS on A3)
    const a3MoeStaticW8 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-30b-a3b" },
      overrides: {
        topology: "mixed",
        cardId: "a3-die64g",
        weightPrecision: "w8a8",
        tpSize: 4,
        dpSize: 1,
        enableEp: true,
        maxModelLen: 8192,
      },
    });
    const { dataset: a3Roof } = resolveExportRooflineDataset(a3MoeStaticW8, {
      ...defaultRuntimeLoad("mixed"),
      kind: "closed",
      concurrency: 256,
    });
    const expertPt = a3Roof.points.find((p) => p.semanticOp.includes(".experts"));
    expect(expertPt).toBeDefined();
    expect(expertPt!.ceilingTflops).toBeLessThanOrEqual(a3Roof.ceiling.secondaryPeakTflops! + 0.01);

    // #20: releases/v0.32.0rc preserves requestedVersion in offline HTML snapshot
    const legacyHtml = buildOfflineEngineeringReportHtml({
      modelInput: { presetId: "qwen3-8b" },
      report: fp8Report,
      load: defaultRuntimeLoad("pd"),
      versionProvenance: {
        requestedVersion: "releases/v0.32.0rc",
        effectiveVersion: "v0.34.0",
        versionSource: "legacy-redirect",
        wasLegacyRedirect: true,
      },
    });
    expect(legacyHtml).toContain("&quot;requestedVersion&quot;: &quot;v0.32.0rc&quot;");
  });

  it("closes cross-branch integration seams (#1-#8: checkpoint precision, spec subfolder/context-kv, PD repair, hetero HBM key, MX_FP8, FULL KVPP, GLM unbind)", () => {
    // #8: Explicit empty weightRevision unbinds GLM-5.2 to uniform-estimate
    const unboundGlm = evaluateWorkbenchDeployment({
      model: { presetId: "glm-5.2-w8a8-challenge", weightRevision: "" },
      overrides: { cardId: "a3-die64g", tpSize: 16, maxModelLen: 8192 },
    });
    expect(unboundGlm.model.quantSource).toBe("uniform-estimate");
    expect(unboundGlm.model.weightRevision).toBeUndefined();

    // #1: Explicit GLM-5.2 W8A8 checkpoint revision + incompatible explicit W4A8 precision blocks boot & export
    const mismatchedGlm = evaluateWorkbenchDeployment({
      model: { presetId: "glm-5.2-w8a8-challenge" },
      overrides: {
        cardId: "a3-die64g",
        tpSize: 16,
        maxModelLen: 8192,
        weightRevision: "e97ca3547016645d3d38d6d770f81c6e13d332d8",
        weightPrecision: "w4a8",
      },
    });
    expect(mismatchedGlm.model.quantSource).toBe("uniform-estimate");
    expect(mismatchedGlm.model.weightRevision).toBeUndefined();
    expect(mismatchedGlm.canBoot).toBe(false);
    expect(() => deployPackTar(mismatchedGlm)).toThrow();

    // #2: Speculative subfolder+model conflict & prefill_context_kv_only on eagle3 rejected in Doctor & Workbench
    const specSubfolderConflict = runSingleConfigDoctor(
      `vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"eagle3","num_speculative_tokens":3,"model":"Draft-Eagle3","subfolder":"eagle3"}'`,
      { mode: "full", version: "main", hardwareFamily: "A3" },
    );
    expect(specSubfolderConflict.hasBlockers).toBe(true);
    const specContextKvConflict = runSingleConfigDoctor(
      `vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"eagle3","num_speculative_tokens":3,"model":"Draft-Eagle3","prefill_context_kv_only":true}'`,
      { mode: "full", version: "main", hardwareFamily: "A3" },
    );
    expect(specContextKvConflict.hasBlockers).toBe(true);
    const specWbBlocked = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        version: "main",
        cardId: "a3-die64g",
        tpSize: 2,
        speculativeConfig: {
          method: "eagle3",
          num_speculative_tokens: 3,
          model: "Draft-Eagle3",
          subfolder: "eagle3",
        },
      },
    });
    expect(specWbBlocked.canBoot).toBe(false);
    expect(() => deployPackTar(specWbBlocked)).toThrow();

    // #4: Asymmetric PD OOM repair preserves already-quantized W4A8 Decode while quantizing BF16 TP16 Prefill
    const asymPdOom = evaluateWorkbenchDeployment({
      model: { presetId: "deepseek-v3-mla" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        tpSize: 16,
        decodeTpSize: 4,
        weightPrecision: "bf16",
        decodeWeightPrecision: "w4a8",
      },
    });
    expect(asymPdOom.canBoot).toBe(false);
    expect(asymPdOom.recommendedAction.patch).toEqual({
      weightPrecision: "w8a8_dynamic",
      decodeTpSize: 8,
    });
    const repairedAsymPd = evaluateWorkbenchDeployment({
      model: { presetId: "deepseek-v3-mla" },
      overrides: {
        ...asymPdOom.effectiveConfig,
        ...asymPdOom.recommendedAction.patch,
      },
    });
    expect(repairedAsymPd.effectiveConfig.decodeWeightPrecision).toBe("w4a8");
    expect(repairedAsymPd.canBoot).toBe(true);

    // #5: Heterogeneous PD sweep config key distinguishes omitted vs explicit 60 GiB Decode HBM
    const heteroDefaultDecodeHbm = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a2-64g",
        totalDeviceGiB: 60,
        tpSize: 2,
        decodeCardId: "950pr-128g",
        decodeTpSize: 1,
      },
    });
    const heteroExplicitDecodeHbm = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a2-64g",
        totalDeviceGiB: 60,
        tpSize: 2,
        decodeCardId: "950pr-128g",
        decodeTotalDeviceGiB: 60,
        decodeTpSize: 1,
      },
    });
    expect(computeSweepConfigKey(heteroDefaultDecodeHbm)).not.toBe(
      computeSweepConfigKey(heteroExplicitDecodeHbm),
    );

    // #6: MX_FP8 underscore alias blocked on non-A5 in Doctor
    const mxFp8Underscore = runSingleConfigDoctor(
      "vllm serve Qwen/Qwen3-8B-MX_FP8 -tp 2 --quantization ascend",
      {
        mode: "full",
        version: "v0.34.0",
        hardwareFamily: "A3",
      },
    );
    expect(mxFp8Underscore.hasBlockers).toBe(true);

    // #7: FULL graphMode triggers KVPP blocker in knobConflictEngine
    const kvppFullGraph = evaluateKnobRecipe(
      { ...DEFAULT_SANDBOX_CONTEXT, graphMode: "FULL" },
      { cfg_enable_kvpp: true },
    );
    expect(kvppFullGraph.findings.some((f) => f.id === "rule-kvpp-constraints-blocker")).toBe(true);
  });

  it("SSR renders left-rail deployment quick controls without 2D Elevation loading flash and caps >128-rank options", () => {
    const html = renderWorkbenchSsr(
      "/tools?preset=qwen3-30b-a3b&topology=mixed&card=a2-64g&tp=4&dp=4&pp=4&ep=1",
    );
    expect(html).toContain('data-testid="wb2-tree-quick-controls"');
    expect(html).toContain('data-testid="wb2-tree-card-select"');
    expect(html).toContain('data-testid="wb2-tree-version-select"');
    expect(html).toContain('data-testid="wb2-tree-tp-select"');
    expect(html).toContain('data-testid="wb2-tree-dp-select"');
    expect(html).toContain('data-testid="wb2-tree-pp-select"');
    expect(html).toContain('data-testid="wb2-tree-ep-toggle"');
    expect(html).toContain('data-testid="wb2-tree-open-settings"');
    expect(html).toContain('data-testid="wb2-tree-open-script"');
    expect(html).toMatch(/<option value="16" disabled="">TP16<\/option>/);
    expect(html).not.toContain('class="wb2-elevation"');
    expect(html).not.toContain("载入三维剖面");

    // Inherited script TP16 (GLM-5.2) + URL ?topology=mixed&dp=4&knob=pp: SettingsDrawer disables PP4 (16*4*4 = 256 > 128)
    const glmDrawerHtml = renderWorkbenchSsr("/tools?topology=mixed&dp=4&knob=pp");
    expect(glmDrawerHtml).toContain('data-testid="wb25-pp-select"');
    expect(glmDrawerHtml).toMatch(/<option value="4" disabled="">4<\/option>/);
  });

  it("handles verifier edge-case contracts (GLM-5.2 script re-parse, Decode HBM isolation on Prefill card change, and pool=decode deep-link alignment)", () => {
    // P2-1: Default GLM-5.2 script arg `/models/GLM-5.2-w8a8` resolves cleanly to challenge preset while unregistered variants reject
    expect(matchPresetFromScriptArg("/models/GLM-5.2-w8a8", presets)).toBe("glm-5.2-w8a8-challenge");
    expect(matchPresetFromScriptArg("GLM-5.2", presets)).toBe("glm-5.2-w8a8-challenge");
    expect(matchPresetFromScriptArg("/models/GLM-5.2-Lite-w8a8", presets)).toBeNull();

    // P1-3 Case A: Both pools on A3 @ 60.96 GiB -> changing Prefill card to A2 preserves Decode's 60.96 GiB visible HBM
    const sharedHbmPd = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        totalDeviceGiB: 60.96,
        tpSize: 4,
        decodeTpSize: 2,
      },
    });
    const patchShared = buildIsolatedPoolPatch(sharedHbmPd, "prefill", { cardId: "a2-64g" });
    const afterShared = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { ...sharedHbmPd.effectiveConfig, ...patchShared },
    });
    expect(afterShared.decodePlan?.inputSummary.totalDeviceGiB).toBeCloseTo(60.96, 3);
    expect(afterShared.roles.find((r) => r.role === "decode")?.ranks[0]?.hbmGiB).toBeCloseTo(60.96, 3);

    // P1-3 Case B: Prefill A3 @ 60.96 GiB + Decode A2 @ nominal 64 GiB -> changing Prefill card to A2 preserves Decode's 64 GiB
    const splitHbmPd = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        totalDeviceGiB: 60.96,
        tpSize: 4,
        decodeCardId: "a2-64g",
        decodeTpSize: 2,
      },
    });
    expect(splitHbmPd.roles.find((r) => r.role === "decode")?.ranks[0]?.hbmGiB).toBe(64);
    const patchSplit = buildIsolatedPoolPatch(splitHbmPd, "prefill", { cardId: "a2-64g" });
    const afterSplit = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { ...splitHbmPd.effectiveConfig, ...patchSplit },
    });
    expect(afterSplit.decodePlan?.inputSummary.totalDeviceGiB).toBe(64);
    expect(afterSplit.roles.find((r) => r.role === "decode")?.ranks[0]?.hbmGiB).toBe(64);

    // P2-2: Deep-link `pool=decode&knob=tp` aligns auto-opened SettingsDrawer with Decode pool,
    // and out-of-range `pool=decode&rank=5` stays in Decode pool instead of leaking into Prefill Rank 5
    const decodeKnobHtml = renderWorkbenchSsr(
      "/tools?preset=qwen3-8b&topology=pd&tp=8&d.tp=2&rank=1&pool=decode&knob=tp",
    );
    expect(decodeKnobHtml).toMatch(/aria-pressed="true"[^>]*data-testid="wb25-edit-pool-decode"/);
    expect(decodeKnobHtml).toContain(">D 池<");

    const outOfRangeDecodeRankHtml = renderWorkbenchSsr(
      "/tools?preset=qwen3-8b&topology=pd&tp=8&d.tp=2&rank=5&pool=decode",
    );
    expect(outOfRangeDecodeRankHtml).toContain(">D 池<");
  });
});
