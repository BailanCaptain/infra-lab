import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "../../sim/modelspec/deployCalculator";
import { resolveModelFromPreset } from "../../sim/modelspec/modelResolution";
import { evaluatePdDeployPlan } from "../../sim/modelspec/pdDeployCalculator";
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
});
