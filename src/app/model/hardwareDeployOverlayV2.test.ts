import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "../../sim/modelspec/deployCalculator";
import { resolveModelFromPreset } from "../../sim/modelspec/modelResolution";
import { evaluatePdDeployPlan } from "../../sim/modelspec/pdDeployCalculator";
import { deployPackTar } from "../../sim/pareto/a3/deployPackTar";
import { evaluateWorkbenchDeployment } from "../../sim/pareto/a3/trace/deploymentEvaluator";
import { resolveWorkbenchUrlSnapshot } from "../tools/workbench/v25/shell/urlSnapshotResolver";
import {
  buildNativeHardwareOverlayParams,
  listWorkbenchModelPresets,
} from "../tools/workbench/workbenchDeployBridge";
import {
  buildCalculatorReturnToFromDeployAny,
  buildHardwareDeployHrefV2,
  buildOverlayV2FromPdReport,
  buildOverlayV2FromSinglePlan,
  computeRankShardSummary,
  encodeHardwareDeployOverlay,
  encodeHardwareDeployOverlayAny,
  encodeHardwareDeployOverlayV2,
  extractPrimaryOverlayPayload,
  type HardwareDeployOverlayPayload,
  type HardwareDeployOverlayPayloadV2,
  isHardwareDeployOverlayV2,
  MAX_DEPLOY_OVERLAY_PARAM_CHARS,
  parseHardwareDeployOverlay,
  parseHardwareDeployOverlayAny,
  parseHardwareDeployOverlayV2,
  poolSliceV2ToLegacyPayload,
} from "./hardwareDeployOverlay";

describe("hardwareDeployOverlay v2 与 3 项事实纠偏", () => {
  it("修复 EP=off + DP>1 MoE 跨 DP All-Gather/Reduce-Scatter 通信文案与 enable_shared_expert_dp 透传", () => {
    const epOffDp2: HardwareDeployOverlayPayload = {
      modelKey: "deepseek-v3-mla",
      cardId: "a2-64g",
      tp: 4,
      pp: 1,
      dp: 2,
      ep: false,
      totalRanks: 8,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 30,
      kvGiB: 20,
      runtimeGiB: 4,
      oomStatus: "fits",
      calc: { enableSharedExpertDp: true },
    };
    const r0 = computeRankShardSummary(epOffDp2, 0);
    expect(r0.collectiveSummary).toContain("All-Gather / Reduce-Scatter");
    expect(r0.collectiveSummary).toContain("dummy batch");
    expect(r0.collectiveSummary).not.toContain("推理期无梯度同步");
    // EP=off => enable_shared_expert_dp is NOT effective, so shared expert text remains TP-sharded
    expect(r0.moeSummary).toContain("按 1/4 切分");

    // EP=on + TP=8 + enableSharedExpertDp=true + numRedundantExperts=16
    const epOnSedp: HardwareDeployOverlayPayload = {
      modelKey: "deepseek-v3-mla",
      cardId: "a3-die64g",
      tp: 8,
      pp: 1,
      dp: 2,
      ep: true,
      totalRanks: 16,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 24,
      kvGiB: 30,
      runtimeGiB: 4,
      oomStatus: "fits",
      calc: {
        enableSharedExpertDp: true,
        enableEplb: true,
        numRedundantExperts: 16,
      },
    };
    const encodedV1 = encodeHardwareDeployOverlay(epOnSedp);
    const parsedV1 = parseHardwareDeployOverlay(encodedV1);
    expect(parsedV1?.calc?.enableSharedExpertDp).toBe(true);
    expect(parsedV1?.calc?.numRedundantExperts).toBe(16);

    const rEp = computeRankShardSummary(parsedV1!, 0);
    expect(rEp.moeSummary).toContain("enable_shared_expert_dp");
    expect(rEp.moeSummary).toContain("完整复制");
    expect(rEp.moeSummary).toContain("冗余副本");
    expect(rEp.moeSummary).toContain("17 个/卡");
  });

  it("Overlay v2 单池多机往返编解码（含每 PP Stage 真实柱高 + 10 桶权重解剖）并自动进入 level=cluster", () => {
    const plan = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      ppSize: 2,
      dpSize: 1,
      enableEp: true,
      enableSharedExpertDp: true,
    });
    const v2 = buildOverlayV2FromSinglePlan(plan, {
      modelKey: "deepseek-v3-mla",
      modelDisplayName: "DeepSeek-V3",
      calc: { weightPrecision: "w8a8_dynamic", enableSharedExpertDp: true },
    });

    const encoded = encodeHardwareDeployOverlayV2(v2);
    expect(encoded.length).toBeLessThanOrEqual(MAX_DEPLOY_OVERLAY_PARAM_CHARS);

    const parsedV2 = parseHardwareDeployOverlayV2(encoded);
    expect(parsedV2).not.toBeNull();
    expect(parsedV2?.v).toBe(2);
    expect(parsedV2?.mode).toBe("single");
    expect(parsedV2?.pool?.ppStageBars?.length).toBe(2);
    expect(parsedV2?.pool?.ppStageBars?.[0]?.anatomy?.dense).toBeGreaterThan(0);
    expect(parsedV2?.pool?.ppStageBars?.[1]?.anatomy?.dense).toBe(0);
    expect(parsedV2?.pool?.enableSharedExpertDp).toBe(true);

    const parsedAny = parseHardwareDeployOverlayAny(encoded);
    expect(parsedAny && isHardwareDeployOverlayV2(parsedAny)).toBe(true);
    const primary = extractPrimaryOverlayPayload(parsedAny!);
    expect(primary.cardId).toBe("a2-64g");
    expect(primary.totalRanks).toBe(16);

    const href = buildHardwareDeployHrefV2(v2);
    const params = new URLSearchParams(href.slice("#/hardware?".length));
    expect(params.get("level")).toBe("cluster");
    expect(params.get("model")).toBe("atlas-800t-a2");
  });

  it("Overlay v2 PD 异构双池往返编解码并自动进入 level=pd-overview，且超大 PP 长度守卫有效", () => {
    const model = resolveModelFromPreset("deepseek-v3-mla");
    const pdReport = evaluatePdDeployPlan({
      model,
      connector: "MooncakeConnectorV1",
      prefill: {
        cardId: "a3-die64g",
        instanceCount: 2,
        weightPrecision: "w8a8_dynamic",
        kvCacheDtype: "auto",
        tpSize: 8,
        ppSize: 1,
        dpSize: 2,
        pcpSize: 1,
        dcpSize: 1,
        enableEp: true,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
        maxNumBatchedTokens: 2048,
        maxNumSeqs: 128,
        cudagraphMode: "PIECEWISE",
      },
      decode: {
        cardId: "a2-64g",
        instanceCount: 4,
        weightPrecision: "w8a8_dynamic",
        kvCacheDtype: "auto",
        tpSize: 4,
        ppSize: 1,
        dpSize: 4,
        pcpSize: 1,
        dcpSize: 1,
        enableEp: true,
        gpuMemoryUtilization: 0.92,
        maxModelLen: 8192,
        maxNumBatchedTokens: 2048,
        maxNumSeqs: 256,
        cudagraphMode: "PIECEWISE",
      },
    });
    const v2 = buildOverlayV2FromPdReport(pdReport, {
      modelKey: "deepseek-v3-mla",
    });

    const encoded = encodeHardwareDeployOverlayV2(v2);
    expect(encoded.length).toBeLessThanOrEqual(MAX_DEPLOY_OVERLAY_PARAM_CHARS);

    const parsed = parseHardwareDeployOverlayV2(encoded);
    expect(parsed?.mode).toBe("pd");
    expect(parsed?.prefill?.cardId).toBe("a3-die64g");
    expect(parsed?.prefill?.instanceCount).toBe(2);
    expect(parsed?.decode?.cardId).toBe("a2-64g");
    expect(parsed?.decode?.instanceCount).toBe(4);
    expect(parsed?.connector).toBe("MooncakeConnectorV1");
    expect(parsed?.transferDirection).toBe("d-pull");
    expect(parsed?.kvHeadMergeRatio).toBe(1);
    expect(parsed?.pdCrossBlocked).toBeUndefined();

    const href = buildHardwareDeployHrefV2(v2);
    const params = new URLSearchParams(href.slice("#/hardware?".length));
    expect(params.get("level")).toBe("pd-overview");
    expect(params.get("model")).toBe("atlas-800i-a3");

    const returnHref = buildCalculatorReturnToFromDeployAny(parsed!);
    expect(returnHref).toContain("topology=pd");

    // Length budget guard: huge PP=32 payload automatically trims anatomy to stay <= 4096 chars
    const hugeBars = Array.from({ length: 32 }, (_, s) => ({
      stage: s,
      wGiB: 12.345,
      kvGiB: 40.123,
      anatomy: {
        attn: 2.1,
        dense: 0,
        routed: 8.2,
        eplb: 0.5,
        shared: 0.6,
        embed: s === 0 ? 0.4 : 0,
        norm: 0.1,
        scale: 0.2,
        nz: 0.245,
        engram: 0,
      },
    }));
    const hugeV2: HardwareDeployOverlayPayloadV2 = {
      v: 2,
      mode: "single",
      modelKey: "deepseek-v3-mla",
      pool: {
        cardId: "a2-64g",
        tp: 1,
        pp: 32,
        dp: 1,
        pcp: 1,
        dcp: 1,
        ep: true,
        totalRanks: 32,
        instanceCount: 1,
        cardGiB: 64,
        u: 0.9,
        weightGiB: 12.345,
        kvGiB: 40.123,
        runtimeGiB: 3.2,
        ppStageBars: hugeBars,
        oomStatus: "fits",
      },
    };
    const hugeEncoded = encodeHardwareDeployOverlayV2(hugeV2);
    expect(hugeEncoded.length).toBeLessThanOrEqual(MAX_DEPLOY_OVERLAY_PARAM_CHARS);
    const hugeParsed = parseHardwareDeployOverlayV2(hugeEncoded);
    expect(hugeParsed?.pool?.ppStageBars?.length).toBe(32);

    // P1 regression: poolSliceV2ToLegacyPayload must NOT bleed Prefill's pcp/dpLocal/enableSharedExpertDp/numRedundantExperts from v2.calc into Decode
    const pdBleedCheck: HardwareDeployOverlayPayloadV2 = {
      v: 2,
      mode: "pd",
      modelKey: "deepseek-v3-mla",
      prefill: {
        cardId: "a3-die64g",
        tp: 4,
        pp: 1,
        dp: 2,
        pcp: 2,
        dcp: 1,
        ep: true,
        dpLocal: 2,
        enableSharedExpertDp: true,
        enableEplb: true,
        numRedundantExperts: 16,
        totalRanks: 16,
        instanceCount: 1,
        cardGiB: 64,
        u: 0.9,
        weightGiB: 20,
        kvGiB: 30,
        runtimeGiB: 4,
        oomStatus: "fits",
      },
      decode: {
        cardId: "a2-64g",
        tp: 4,
        pp: 1,
        dp: 2,
        pcp: 1,
        dcp: 1,
        ep: true,
        totalRanks: 8,
        instanceCount: 1,
        cardGiB: 64,
        u: 0.92,
        weightGiB: 22,
        kvGiB: 30,
        runtimeGiB: 4,
        oomStatus: "fits",
      },
      calc: {
        pcp: 2,
        dpLocal: 2,
        enableSharedExpertDp: true,
        enableEplb: true,
        numRedundantExperts: 16,
        weightPrecision: "w8a8_dynamic",
      },
    };
    const decodeLegacy = poolSliceV2ToLegacyPayload(pdBleedCheck, pdBleedCheck.decode!);
    expect(decodeLegacy.calc?.pcp).toBeUndefined();
    expect(decodeLegacy.calc?.dpLocal).toBeUndefined();
    expect(decodeLegacy.calc?.enableSharedExpertDp).toBeUndefined();
    expect(decodeLegacy.calc?.enableEplb).toBeUndefined();
    expect(decodeLegacy.calc?.numRedundantExperts).toBeUndefined();
    expect(decodeLegacy.calc?.weightPrecision).toBe("w8a8_dynamic");
    expect(parseHardwareDeployOverlayAny(encodeHardwareDeployOverlayAny(pdBleedCheck))).not.toBeNull();
  });

  it("B1.8 & R3: round-trips version/pdGatewayPolicy/bs/nz/hcclBuff/graphMax/v2/presetId and omits obsolete panel=reconcile", () => {
    const plan = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      weightNzMode: 2,
      blockSize: 128,
      hcclBuffsizeMiB: 512,
      tpSize: 8,
      ppSize: 1,
      dpSize: 1,
      enableEp: true,
      version: "v0.34.0",
    });
    const v2 = buildOverlayV2FromSinglePlan(plan, {
      modelKey: "deepseek-v3-mla",
      calc: {
        subMode: "reconcile",
        presetId: "deepseek-v3.2",
        weightPrecision: "w8a8_dynamic",
        weightNzMode: 2,
        blockSize: 128,
        hcclBuffsizeMiB: 512,
        maxCudagraphCaptureSize: 256,
        useV2ModelRunner: true,
        pdGatewayPolicy: "motor-kv-aware",
        version: "v0.34.0",
      },
    });
    const encoded = encodeHardwareDeployOverlayV2(v2);
    const parsed = parseHardwareDeployOverlayV2(encoded);
    expect(parsed?.calc?.presetId).toBe("deepseek-v3.2");
    expect(parsed?.calc?.maxCudagraphCaptureSize).toBe(256);
    expect(parsed?.calc?.pdGatewayPolicy).toBe("motor-kv-aware");
    expect(parsed?.calc?.blockSize).toBe(128);
    expect(parsed?.calc?.weightNzMode).toBe(2);
    expect(parsed?.calc?.hcclBuffsizeMiB).toBe(512);
    expect(parsed?.calc?.useV2ModelRunner).toBe(true);
    expect(parsed?.calc?.version).toBe("v0.34.0");

    const returnHref = buildCalculatorReturnToFromDeployAny(parsed!);
    const sp = new URLSearchParams(returnHref.slice("/tools?".length));
    expect(sp.get("panel")).toBeNull();
    expect(sp.get("preset")).toBe("deepseek-v3.2");
    expect(sp.get("bs")).toBe("128");
    expect(sp.get("nz")).toBe("2");
    expect(sp.get("hcclBuff")).toBe("512");
    expect(sp.get("graphMax")).toBe("256");
    expect(sp.get("v2")).toBe("1");
    expect(sp.get("pdGatewayPolicy")).toBe("motor-kv-aware");
    expect(sp.get("version")).toBe("v0.34.0");

    // #30 P2-3: buildHardwareDeployHrefV2 preserves valid rank (and drops out-of-range rank)
    const hrefWithRank = buildHardwareDeployHrefV2(
      v2,
      new URLSearchParams("rank=5&fromPage=tensor-parallel"),
    );
    const hrefQuery = new URLSearchParams(hrefWithRank.slice("#/hardware?".length));
    expect(hrefQuery.get("rank")).toBe("5");
    expect(hrefQuery.get("fromPage")).toBe("tensor-parallel");

    const hrefOutOfRange = buildHardwareDeployHrefV2(v2, new URLSearchParams("rank=999"));
    expect(new URLSearchParams(hrefOutOfRange.slice("#/hardware?".length)).get("rank")).toBeNull();
  });

  it("P1-1: lossless /#/tools <-> /#/hardware round-trip preserves hbm, connector, exportBlockReasons, pdGatewayPolicy, vit, bs, hcclBuff, v2, nz", () => {
    const presets = listWorkbenchModelPresets();

    // Case 1: Asymmetric PD with custom hbm=48 / d.hbm=48 + unsupported MooncakeConnectorV2 + pdGatewayPolicy + bs/hcclBuff/v2/nz
    const inboundPdParams = new URLSearchParams(
      "preset=qwen3-30b-a3b&topology=pd&card=a3-die64g&hbm=48&tp=2&dp=1&pp=1&ep=1&u=0.9&maxLen=8192&batchTokens=8192&maxSeqs=4&pCount=1&dCount=1&d.tp=4&d.pp=1&d.dp=1&d.ep=1&d.u=0.92&d.hbm=48&d.maxLen=8192&d.batchTokens=4096&d.maxSeqs=16&connector=MooncakeConnectorV2&pdGatewayPolicy=motor-kv-aware&bs=128&hcclBuff=512&v2=1&nz=2",
    );
    const beforeSnap = resolveWorkbenchUrlSnapshot(inboundPdParams, presets);
    expect(beforeSnap.parseError).toBeNull();
    const beforeReport = evaluateWorkbenchDeployment({
      model: beforeSnap.modelInput,
      scriptText: beforeSnap.scriptText,
      overrides: beforeSnap.overridesA,
    });
    expect(beforeReport.effectiveConfig.totalDeviceGiB).toBe(48);
    expect(beforeReport.effectiveConfig.pdGatewayPolicy).toBe("motor-kv-aware");
    expect(beforeReport.effectiveConfig.blockSize).toBe(128);
    expect(beforeReport.effectiveConfig.hcclBuffsizeMiB).toBe(512);
    expect(beforeReport.effectiveConfig.useV2ModelRunner).toBe(true);
    expect(beforeReport.effectiveConfig.weightNzMode).toBe(2);
    expect(
      beforeReport.effectiveConfig.exportBlockReasons?.some((r) => r.includes("MooncakeConnectorV2")),
    ).toBe(true);

    const hwQueryStr = buildNativeHardwareOverlayParams(beforeReport, {
      preserveParams: inboundPdParams,
    });
    expect(hwQueryStr).not.toBeNull();
    const hwParams = new URLSearchParams(hwQueryStr!);
    const parsedOverlay = parseHardwareDeployOverlayAny(hwParams.get("deploy"));
    expect(parsedOverlay).not.toBeNull();

    const returnHref = buildCalculatorReturnToFromDeployAny(parsedOverlay!, hwParams);
    const returnParams = new URLSearchParams(returnHref.slice("/tools?".length));
    expect(returnParams.get("hbm")).toBe("48");
    expect(returnParams.get("connector")).toBe("MooncakeConnectorV2");
    expect(returnParams.get("pdGatewayPolicy")).toBe("motor-kv-aware");
    expect(returnParams.get("bs")).toBe("128");
    expect(returnParams.get("hcclBuff")).toBe("512");
    expect(returnParams.get("v2")).toBe("1");
    expect(returnParams.get("nz")).toBe("2");

    const afterSnap = resolveWorkbenchUrlSnapshot(returnParams, presets);
    expect(afterSnap.parseError).toBeNull();
    const afterReport = evaluateWorkbenchDeployment({
      model: afterSnap.modelInput,
      scriptText: afterSnap.scriptText,
      overrides: afterSnap.overridesA,
    });

    expect(afterReport.canBoot).toBe(beforeReport.canBoot);
    expect(afterReport.effectiveConfig.exportBlockReasons).toEqual(
      beforeReport.effectiveConfig.exportBlockReasons,
    );
    expect(afterReport.effectiveConfig).toEqual(beforeReport.effectiveConfig);

    // Case 2: VLM single-pool with vit=1 + custom hbm=60.96
    const inboundVlmParams = new URLSearchParams(
      "preset=qwen3-vl-8b-instruct&card=a3-die64g&hbm=60.96&tp=2&vit=1&bs=64&hcclBuff=256&v2=0&nz=0&maxLen=8192",
    );
    const vlmBeforeSnap = resolveWorkbenchUrlSnapshot(inboundVlmParams, presets);
    const vlmBeforeReport = evaluateWorkbenchDeployment({
      model: vlmBeforeSnap.modelInput,
      scriptText: vlmBeforeSnap.scriptText,
      overrides: vlmBeforeSnap.overridesA,
    });
    expect(vlmBeforeReport.effectiveConfig.includeVisionEncoder).toBe(true);
    expect(vlmBeforeReport.effectiveConfig.totalDeviceGiB).toBe(60.96);

    const vlmHwQuery = buildNativeHardwareOverlayParams(vlmBeforeReport, {
      preserveParams: inboundVlmParams,
    });
    expect(vlmHwQuery).not.toBeNull();
    const vlmHwParams = new URLSearchParams(vlmHwQuery!);
    const vlmParsed = parseHardwareDeployOverlayAny(vlmHwParams.get("deploy"));
    expect(vlmParsed).not.toBeNull();
    const vlmReturnHref = buildCalculatorReturnToFromDeployAny(vlmParsed!, vlmHwParams);
    const vlmReturnParams = new URLSearchParams(vlmReturnHref.slice("/tools?".length));
    expect(vlmReturnParams.get("vit")).toBe("1");
    expect(vlmReturnParams.get("hbm")).toBe("60.96");

    const vlmAfterSnap = resolveWorkbenchUrlSnapshot(vlmReturnParams, presets);
    const vlmAfterReport = evaluateWorkbenchDeployment({
      model: vlmAfterSnap.modelInput,
      scriptText: vlmAfterSnap.scriptText,
      overrides: vlmAfterSnap.overridesA,
    });
    expect(vlmAfterReport.canBoot).toBe(vlmBeforeReport.canBoot);
    expect(vlmAfterReport.effectiveConfig.exportBlockReasons).toEqual(
      vlmBeforeReport.effectiveConfig.exportBlockReasons,
    );
    expect(vlmAfterReport.effectiveConfig).toEqual(vlmBeforeReport.effectiveConfig);
  });

  it("GPT P1-1 / P1-2 / P1-3: redacts private script connector tokens, fails closed when mandatory safety metadata overflows 4096 chars, and round-trips asymmetric Decode card/precision/cudagraph/specTokens/weightRevision", () => {
    const presets = listWorkbenchModelPresets();

    // GPT P1-1: Locally imported script with dummy secret inside unsupported kv_connector must NEVER leak into URLs
    const secretToken = "sk-live-9876543210abcdef123456";
    const secretScript = `vllm serve Qwen/Qwen3-8B --tp 2 --kv-transfer-config '{"kv_connector":"PrivateConn_${secretToken}","kv_role":"kv_producer"}'`;
    const secretReport = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      scriptText: secretScript,
      overrides: { topology: "pd", cardId: "a3-die64g", maxModelLen: 8192 },
    });
    expect(secretReport.canSimulateLive).toBe(false);
    expect(() => deployPackTar(secretReport)).toThrow(/部署包导出受阻/);
    const secretHwQuery = buildNativeHardwareOverlayParams(secretReport);
    expect(secretHwQuery).not.toBeNull();
    expect(secretHwQuery!).not.toContain(secretToken);
    const secretHwParams = new URLSearchParams(secretHwQuery!);
    const secretParsed = parseHardwareDeployOverlayAny(secretHwParams.get("deploy"));
    expect(secretParsed).not.toBeNull();
    const secretReturnHref = buildCalculatorReturnToFromDeployAny(secretParsed!, secretHwParams);
    expect(secretReturnHref).not.toContain(secretToken);
    expect(secretReturnHref).toContain("connector=UnsupportedConnector");
    expect(secretReturnHref).toContain("wb.blockers=");
    const secretAfterSnap = resolveWorkbenchUrlSnapshot(
      new URLSearchParams(secretReturnHref.slice("/tools?".length)),
      presets,
    );
    const secretAfterReport = evaluateWorkbenchDeployment({
      model: secretAfterSnap.modelInput,
      scriptText: secretAfterSnap.scriptText,
      overrides: secretAfterSnap.overridesA,
    });
    expect(secretAfterReport.canSimulateLive).toBe(false);
    expect(() => deployPackTar(secretAfterReport)).toThrow(/部署包导出受阻/);

    // GPT P1-2: Oversized payload with mandatory safety blockers must NEVER fail open by dropping calc/blockers
    const qwen8b = resolveModelFromPreset("qwen3-8b");
    const pdSmall = evaluatePdDeployPlan({
      model: qwen8b,
      connector: "MooncakeConnectorV1",
      prefill: {
        cardId: "a3-die64g",
        instanceCount: 1,
        weightPrecision: "bf16",
        kvCacheDtype: "auto",
        tpSize: 1,
        ppSize: 16,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
        maxNumBatchedTokens: 4096,
        maxNumSeqs: 4,
        cudagraphMode: "PIECEWISE",
      },
      decode: {
        cardId: "a3-die64g",
        instanceCount: 1,
        weightPrecision: "bf16",
        kvCacheDtype: "auto",
        tpSize: 1,
        ppSize: 16,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
        maxNumBatchedTokens: 4096,
        maxNumSeqs: 4,
        cudagraphMode: "PIECEWISE",
      },
    });
    const longBlockers = Array.from(
      { length: 4 },
      (_, idx) => `不支持的 P/D KV 连接器 "MooncakeConnectorV2" · 阻断细节 #${idx + 1} ${"X".repeat(160)}`,
    );
    const safetyOverlay = buildOverlayV2FromPdReport(pdSmall, {
      modelKey: "qwen3-8b",
      calc: {
        presetId: "qwen3-8b",
        rawConnector: "MooncakeConnectorV2",
        exportBlockReasons: longBlockers,
      },
    });
    const encodedSafety = encodeHardwareDeployOverlayV2(safetyOverlay);
    expect(encodedSafety.length).toBeLessThanOrEqual(MAX_DEPLOY_OVERLAY_PARAM_CHARS);
    const decodedSafety = parseHardwareDeployOverlayV2(encodedSafety);
    expect(decodedSafety?.calc?.rawConnector).toBe("MooncakeConnectorV2");
    expect(decodedSafety?.calc?.exportBlockReasons?.length).toBeGreaterThan(0);

    // GPT P1-3: Asymmetric Decode hardware (310p-24g), precision, cudagraph/eager, specTokens, and weightRevision survive round-trip
    const asymBefore = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b", weightRevision: "rev-2026-q4" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        weightPrecision: "bf16",
        tpSize: 2,
        ppSize: 1,
        dpSize: 1,
        prefillInstances: 1,
        decodeInstances: 1,
        decodeCardId: "310p-24g",
        decodeWeightPrecision: "w8a8sc_310p",
        decodeTpSize: 2,
        decodePpSize: 1,
        decodeDpSize: 1,
        decodeCudagraphMode: "NONE",
        decodeEnforceEager: true,
        decodeNumSpecTokens: 2,
        maxModelLen: 8192,
        decodeMaxModelLen: 8192,
        weightRevision: "rev-2026-q4",
      },
    });
    const asymHwQuery = buildNativeHardwareOverlayParams(asymBefore);
    expect(asymHwQuery).not.toBeNull();
    const asymHwParams = new URLSearchParams(asymHwQuery!);
    const asymOverlay = parseHardwareDeployOverlayAny(asymHwParams.get("deploy"));
    expect(asymOverlay).not.toBeNull();
    const asymReturnHref = buildCalculatorReturnToFromDeployAny(asymOverlay!, asymHwParams);
    const asymReturnParams = new URLSearchParams(asymReturnHref.slice("/tools?".length));
    expect(asymReturnParams.get("d.card")).toBe("310p-24g");
    expect(asymReturnParams.get("d.precision")).toBe("w8a8sc_310p");
    expect(asymReturnParams.get("d.cudagraph")).toBe("NONE");
    expect(asymReturnParams.get("d.eager")).toBe("1");
    expect(asymReturnParams.get("d.specTokens")).toBe("2");
    expect(asymReturnParams.get("weightRev")).toBe("rev-2026-q4");

    const asymAfterSnap = resolveWorkbenchUrlSnapshot(asymReturnParams, presets);
    expect(asymAfterSnap.parseError).toBeNull();
    const asymAfter = evaluateWorkbenchDeployment({
      model: asymAfterSnap.modelInput,
      scriptText: asymAfterSnap.scriptText,
      overrides: asymAfterSnap.overridesA,
    });
    expect(asymAfter.canBoot).toBe(asymBefore.canBoot);
    expect(asymAfter.decodePlan?.card.id).toBe("310p-24g");
    expect(asymAfter.effectiveConfig.decodeWeightPrecision).toBe("w8a8sc_310p");
    expect(asymAfter.effectiveConfig.decodeCudagraphMode).toBe("NONE");
    expect(asymAfter.effectiveConfig.decodeEnforceEager).toBe(true);
    expect(asymAfter.effectiveConfig.decodeNumSpecTokens).toBe(2);
    expect(asymAfter.effectiveConfig.weightRevision).toBe("rev-2026-q4");

    // Follow-up GPT P1-1: credential embedded in speculativeConfig MUST fail closed (never leak into hardware URL)
    const secretSpec = "sk-spec-secret-998877665544";
    const secretSpecReport = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "mixed",
        cardId: "a3-die64g",
        tpSize: 2,
        maxModelLen: 8192,
        numSpecTokens: 2,
        speculativeConfig: {
          method: "draft_model",
          model: `https://user:${secretSpec}@internal.corp/draft`,
          num_speculative_tokens: 2,
        },
      },
    });
    expect(buildNativeHardwareOverlayParams(secretSpecReport)).toBeNull();

    // Follow-up GPT P1-4: explicitly disabled Decode speculation (decodeNumSpecTokens: 0) must NOT round-trip back to 2
    const disabledDecodeSpec = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        tpSize: 2,
        decodeTpSize: 1,
        prefillInstances: 1,
        decodeInstances: 1,
        maxModelLen: 8192,
        decodeMaxModelLen: 8192,
        numSpecTokens: 2,
        speculativeConfig: { method: "ngram", num_speculative_tokens: 2 },
        decodeNumSpecTokens: 0,
      },
    });
    expect(disabledDecodeSpec.decodePlan?.inputSummary.numSpecTokens).toBe(0);
    const disabledHw = buildNativeHardwareOverlayParams(disabledDecodeSpec);
    expect(disabledHw).not.toBeNull();
    const disabledHwParams = new URLSearchParams(disabledHw!);
    const disabledOverlay = parseHardwareDeployOverlayAny(disabledHwParams.get("deploy"));
    expect(disabledOverlay).not.toBeNull();
    const disabledRet = buildCalculatorReturnToFromDeployAny(disabledOverlay!, disabledHwParams);
    const disabledAfterSnap = resolveWorkbenchUrlSnapshot(
      new URLSearchParams(disabledRet.slice("/tools?".length)),
      presets,
    );
    const disabledAfter = evaluateWorkbenchDeployment({
      model: disabledAfterSnap.modelInput,
      scriptText: disabledAfterSnap.scriptText,
      overrides: disabledAfterSnap.overridesA,
    });
    expect(disabledAfter.decodePlan?.inputSummary.numSpecTokens).toBe(0);
  });
});
