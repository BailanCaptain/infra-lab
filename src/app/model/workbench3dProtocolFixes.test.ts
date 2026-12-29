import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error JS experience module tested directly
import { computePoolFleetCards } from "../../../experiences/hardware/deploy-cluster.js";
// @ts-expect-error JS experience module tested directly
import * as deployProtocol from "../../../experiences/hardware/deploy-protocol.js";
import { catalog, getCatalogModel } from "../../sim/modelspec/catalog";
import { evaluateWorkbenchDeployment } from "../../sim/pareto/a3/workbenchTrace";
import { parseV25UrlParams } from "../tools/workbench/v25/shell/urlCodecV25";
import {
  buildCleanTopologySwitchOverrides,
  buildNativeHardwareOverlayParams,
  extractCleanPdPoolOverrides,
} from "../tools/workbench/workbenchDeployBridge";
import {
  buildBuiltinCatalogWorkbenchHandoff,
  CARD_TO_FALLBACK_3D_HARDWARE,
  resolveCatalogDeployPlan,
  resolveCatalogVersionNotice,
} from "./catalogPlanLite";
import {
  buildCalculatorReturnToFromDeployAny,
  buildHardwareDeployHrefV2,
  buildOverlayV2FromPdReport,
  parseHardwareDeployOverlayV2,
  poolSliceV2ToLegacyPayload,
} from "./hardwareDeployOverlay";
import { resolveExperienceBackTarget } from "./qwen-frame";

const { computeDeployRankShard, DEPLOY_MODEL_SPECS, parseDeployParam, resolveCustomSpecOverride } =
  deployProtocol;

describe("18-Model 3D Protocol, Round-Trip & Catalog Fixes (P2-11..P2-17, P3-02..P3-04)", () => {
  it("P2-11..P2-14: all 18 catalog models round-trip into deploy-protocol.js with exact layers, experts, MLA, and bootable auto-search", () => {
    expect(catalog.length).toBeGreaterThanOrEqual(18);
    for (const entry of catalog) {
      const report = evaluateWorkbenchDeployment({
        model: { presetId: entry.id },
        overrides: { topology: "mixed", cardId: "a3-die64g" },
      });
      if (entry.id === "kimi-k3.1-pro") {
        const s = report.primaryPlan.inputSummary;
        expect(s.tpSize * s.dpSize * s.ppSize).toBeGreaterThan(32);
        expect(report.canBoot).toBe(true);
      }

      const query = buildNativeHardwareOverlayParams(report);
      expect(query, `3D query should serialize for ${entry.id}`).toBeTruthy();
      const params = new URLSearchParams(query!);
      const parsed = parseDeployParam(params.get("deploy"), {
        customModelRaw: params.get("customModel"),
      });
      expect(parsed, `deploy-protocol should parse ${entry.id}`).toBeTruthy();
      const pool = parsed.mode === "pd" ? parsed.prefill : parsed;
      const baseSpec =
        (pool.presetId && DEPLOY_MODEL_SPECS[pool.presetId]) ||
        DEPLOY_MODEL_SPECS[pool.model] ||
        DEPLOY_MODEL_SPECS["custom-moe"];
      const resolvedSpec = resolveCustomSpecOverride(baseSpec, params.get("customModel"));
      expect(resolvedSpec.L, `${entry.id} numLayers`).toBe(entry.spec.numLayers);

      const shard = computeDeployRankShard(pool, 0, 0, params.get("customModel"));
      expect(shard.ppText, `${entry.id} ppText`).toContain(String(entry.spec.numLayers));

      const firstMoe = entry.spec.layers.find((l) => l.mlp.kind === "moe");
      if (firstMoe && firstMoe.mlp.kind === "moe") {
        expect(resolvedSpec.nExp, `${entry.id} numExperts`).toBe(firstMoe.mlp.numExperts);
      }

      if (entry.id.startsWith("deepseek-v4-1-flash")) {
        expect(Boolean(resolvedSpec.mla), `${entry.id} must be MLA`).toBe(true);
        expect(shard.kvText, `${entry.id} kvText must mention MLA`).toContain("MLA");
        expect(shard.kvText, `${entry.id} kvText must not replicate GQA KV`).not.toContain("KV 头复制");
      }
    }

    expect(DEPLOY_MODEL_SPECS["glm-5.4"]?.L).toBe(78);
    expect(DEPLOY_MODEL_SPECS.hy4?.L).toBe(78);
    expect(DEPLOY_MODEL_SPECS["hy4-flash"]?.L).toBe(42);
    expect(DEPLOY_MODEL_SPECS["hy4-flash"]?.nExp).toBe(512);
    expect(DEPLOY_MODEL_SPECS["minimax-m3.1-flash"]?.L).toBe(60);
    expect(DEPLOY_MODEL_SPECS["kimi-k3.1-pro"]?.L).toBe(93);
    expect(DEPLOY_MODEL_SPECS["kimi-k3.1-pro"]?.nExp).toBe(896);
  });

  it("P2-14 #2: all fallback 3D hardware IDs exist in experiences/hardware/model-catalog.js", () => {
    const catalogSource = readFileSync(
      resolve(process.cwd(), "experiences/hardware/model-catalog.js"),
      "utf8",
    );
    for (const [cardId, hwId] of Object.entries(CARD_TO_FALLBACK_3D_HARDWARE)) {
      expect(
        catalogSource.includes(`'${hwId}'`) || catalogSource.includes(`"${hwId}"`),
        `Fallback 3D hardware id ${hwId} for ${cardId} must exist in model-catalog.js`,
      ).toBe(true);
    }
  });

  it("P2-15 & P3-02 & P3-04: 3D overlay, catalog, and topology switches preserve asymmetric PD & advanced knobs", () => {
    const report = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-30b-a3b" },
      overrides: {
        topology: "pd",
        version: "v0.34.0",
        cardId: "a3-die64g",
        weightPrecision: "w8a8",
        tpSize: 4,
        dpSize: 1,
        enableEp: true,
        enableEplb: true,
        dynamicEplb: true,
        enableMlapo: true,
        prefillInstances: 2,
        decodeCardId: "950pr-128g",
        decodeWeightPrecision: "hif8",
        decodeTpSize: 2,
        decodeDpSize: 2,
        decodeEnableEp: true,
        decodeInstances: 1,
        payloadGiBps: 40,
        pdGatewayApiReplicas: 3,
        kvConnector: "NixlConnector",
        maxModelLen: 8192,
      },
    });
    const preserve = new URLSearchParams("wb.v=25&wb.side=B&wb.cfg=saved-b");
    const query = buildNativeHardwareOverlayParams(report, { preserveParams: preserve });
    expect(query).toBeTruthy();
    const params = new URLSearchParams(query!);
    const v2 = parseHardwareDeployOverlayV2(params.get("deploy"));
    expect(v2?.mode).toBe("pd");
    expect(v2?.calc?.dynamicEplb).toBe(true);
    expect(v2?.calc?.enableMlapo).toBe(true);
    expect(v2?.calc?.payloadGiBps).toBe(40);
    expect(v2?.calc?.pdGatewayApiReplicas).toBe(3);

    // deploy-protocol.js parses pool-level wp (P3-02)
    const protoParsed = parseDeployParam(params.get("deploy"));
    expect(protoParsed.prefill.weightPrecision).toBe("w8a8");
    expect(protoParsed.decode.weightPrecision).toBe("hif8");

    if (v2?.mode === "pd" && v2.decode) {
      const legacyDecode = poolSliceV2ToLegacyPayload(v2, v2.decode);
      expect(legacyDecode.calc?.weightPrecision).toBe("hif8");
      const returnHref = buildCalculatorReturnToFromDeployAny(v2, params);
      const retParams = new URLSearchParams(returnHref.split("?")[1] ?? "");
      expect(retParams.get("payloadGiBps")).toBe("40");
      expect(retParams.get("pdGatewayApiReplicas")).toBe("3");
      expect(retParams.get("dynamic")).toBe("1");
      expect(retParams.get("mlapo")).toBe("1");

      // P2-15 & P3-04: resolveExperienceBackTarget preserves studio (wb.side=B) and pool=decode&rank=0
      const decodeReturnParams = new URLSearchParams(params);
      decodeReturnParams.set("pool", "decode");
      decodeReturnParams.set("rank", "0");
      const back = resolveExperienceBackTarget(decodeReturnParams);
      const backQ = new URLSearchParams(back.to.split("?")[1] ?? "");
      expect(backQ.get("wb.side")).toBe("B");
      expect(backQ.get("wb.cfg")).toBe("saved-b");
      expect(backQ.get("pool")).toBe("decode");
      expect(backQ.get("rank")).toBe("0");
    }

    if (report.pdPlan) {
      const overlay = buildOverlayV2FromPdReport(report.pdPlan, {
        modelKey: "qwen3-30b-a3b",
        modelDisplayName: "Qwen3-30B-A3B",
      });
      const href = buildHardwareDeployHrefV2(overlay, preserve);
      expect(href).toContain("studio=");
    }

    // Topology switch pd -> mixed -> pd strips all decode* in mixed and preserves kvConnector in pd
    const saved = extractCleanPdPoolOverrides(report.effectiveConfig);
    expect(saved.kvConnector).toBe("NixlConnector");
    const mixed = buildCleanTopologySwitchOverrides("mixed", 8192, report.effectiveConfig);
    expect(mixed.decodeCardId).toBeUndefined();
    expect(mixed.decodeWeightPrecision).toBeUndefined();
    expect(mixed.decodeTotalDeviceGiB).toBeUndefined();
    expect(mixed.decodeEnableEp).toBeUndefined();
    const restoredPd = buildCleanTopologySwitchOverrides("pd", 8192, mixed, saved);
    expect(restoredPd.kvConnector).toBe("NixlConnector");
    expect(restoredPd.decodeCardId).toBe("950pr-128g");

    // Model catalog round-trip preserves PD + d.* + u + maxLen + connector
    const wbParams = new URLSearchParams(
      "preset=qwen3-30b-a3b&topology=pd&card=a3-die64g&tp=4&u=0.82&maxLen=8192&d.card=950pr-128g&d.tp=2&connector=NixlConnector&payloadGiBps=40&pdGatewayApiReplicas=3",
    );
    const m = getCatalogModel("qwen3-30b-a3b")!;
    const plan = resolveCatalogDeployPlan(m, wbParams);
    const handoff = buildBuiltinCatalogWorkbenchHandoff(m, plan, wbParams);
    const backParams = new URLSearchParams(handoff.href.split("?")[1] ?? "");
    expect(backParams.get("topology")).toBe("pd");
    expect(backParams.get("d.card")).toBe("950pr-128g");
    expect(backParams.get("d.tp")).toBe("2");
    expect(backParams.get("u")).toBe("0.82");
    expect(backParams.get("maxLen")).toBe("8192");
    expect(backParams.get("connector")).toBe("NixlConnector");
    expect(backParams.get("payloadGiBps")).toBe("40");
  });

  it("P2-17: deploy-cluster computePoolFleetCards counts A3 physical cards per instance", () => {
    const a3SingleDieTwoInst = computePoolFleetCards({
      targetModel: "atlas-800i-a3",
      totalRanks: 1,
      instanceCount: 2,
    });
    expect(a3SingleDieTwoInst.cardsPerInstance).toBe(1);
    expect(a3SingleDieTwoInst.totalFleetCards).toBe(2);
    expect(a3SingleDieTwoInst.totalFleetDies).toBe(2);

    const a3FourDieTwoInst = computePoolFleetCards({
      targetModel: "atlas-800i-a3",
      totalRanks: 4,
      instanceCount: 2,
    });
    expect(a3FourDieTwoInst.cardsPerInstance).toBe(2);
    expect(a3FourDieTwoInst.totalFleetCards).toBe(4);

    // #16: sparse visibleDevices [0,2] on A3 spans 2 distinct physical cards; 310P is dual-chip
    const a3Sparse = computePoolFleetCards({
      cardId: "a3-die64g",
      targetModel: "atlas-800i-a3",
      totalRanks: 2,
      instanceCount: 1,
      visibleDevices: [0, 2],
    });
    expect(a3Sparse.cardsPerInstance).toBe(2);
    expect(a3Sparse.totalFleetCards).toBe(2);

    const duo310p = computePoolFleetCards({
      cardId: "310p-24g",
      targetModel: "atlas-800-3000",
      totalRanks: 4,
      instanceCount: 2,
    });
    expect(duo310p.diesPerCard).toBe(2);
    expect(duo310p.cardsPerInstance).toBe(2);
    expect(duo310p.totalFleetCards).toBe(4);
  });

  it("Codex review regressions (#5, #6, #8, #9, #10): catalog blockers/scheduler round-trip, hetero 3D non-null, imported no-studio, and Decode pool/rank preservation", () => {
    // #5 & #8: Model Catalog round-trip preserves wb.blockers, unsupported connector, maxSeqs, batchTokens & d.specTokens
    const catalogSourceParams = new URLSearchParams(
      `preset=qwen3-8b&topology=pd&card=a2-64g&tp=2&maxSeqs=32&batchTokens=4096&d.card=a2-64g&d.tp=2&d.specTokens=2&connector=UnsupportedConnector&wb.blockers=${encodeURIComponent(JSON.stringify(['不支持的 P/D KV 连接器 "UnsupportedConnector"']))}`,
    );
    const m = getCatalogModel("qwen3-8b")!;
    const plan = resolveCatalogDeployPlan(m, catalogSourceParams);
    const handoff = buildBuiltinCatalogWorkbenchHandoff(m, plan, catalogSourceParams);
    const back = new URLSearchParams(handoff.href.split("?")[1] ?? "");
    expect(back.get("connector")).toBe("UnsupportedConnector");
    expect(back.get("wb.blockers")).toContain("UnsupportedConnector");
    expect(back.get("maxSeqs")).toBe("32");
    expect(back.get("batchTokens")).toBe("4096");
    expect(back.get("d.specTokens")).toBe("2");

    // #6 & #10: Hetero A2(hbm=60) + 950PR(nominal) builds valid 3D query & preserves selectedPool=decode&rank=1
    const hetero = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a2-64g",
        totalDeviceGiB: 60,
        tpSize: 2,
        decodeCardId: "950pr-128g",
        decodeTpSize: 2,
        maxModelLen: 8192,
      },
    });
    const q = buildNativeHardwareOverlayParams(hetero, {
      selectedPool: "decode",
      selectedRank: 1,
    });
    expect(q).toBeTruthy();
    const qp = new URLSearchParams(q!);
    expect(qp.get("pool")).toBe("decode");
    expect(qp.get("rank")).toBe("1");

    // #9: wb.source=imported prevents emitting stale studio envelope
    const importedPreserve = new URLSearchParams("wb.v=25&wb.source=imported&wb.cfg=stale-old&wb.side=A");
    const importedQ = buildNativeHardwareOverlayParams(hetero, { preserveParams: importedPreserve });
    expect(importedQ).toBeTruthy();
    expect(new URLSearchParams(importedQ!).get("studio")).toBeNull();
  });

  it("P3-03: normalizes releases/ version prefix and surfaces legacy redirect notice in URL codec and catalogPlanLite", () => {
    const v25 = parseV25UrlParams(new URLSearchParams("version=releases/v0.32.0rc&pool=decode"));
    expect(v25.initialOverridesA.version).toBe("v0.34.0");
    expect(v25.versionProvenanceA?.wasLegacyRedirect).toBe(true);
    expect(v25.initialPool).toBe("decode");

    const catalogParams = new URLSearchParams("id=qwen3-8b&version=releases/v0.32.0rc");
    const notice = resolveCatalogVersionNotice(catalogParams);
    expect(notice).toBeTruthy();
    const m = getCatalogModel("qwen3-8b")!;
    const plan = resolveCatalogDeployPlan(m, catalogParams);
    expect(plan.version).toBe("v0.34.0");
  });
});
