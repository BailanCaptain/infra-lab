import { describe, expect, it } from "vitest";
import { catalog, getCatalogModel } from "../../sim/modelspec/catalog";
import {
  GLM52_CHALLENGE_ID,
  GLM52_MODEL_SPEC,
  GLM52_QUANT_PRECISION_MAP,
} from "../../sim/pareto/a3/glm52ChallengePreset";
import { parseV25UrlParams } from "../tools/workbench/v25/shell/urlCodecV25";
import { resolveWorkbenchUrlSnapshot } from "../tools/workbench/v25/shell/urlSnapshotResolver";
import {
  buildModelCatalogHref,
  buildNativeHardwareOverlayParams,
  evaluateWorkbenchDeployment,
  listWorkbenchModelPresets,
} from "../tools/workbench/workbenchDeployBridge";
import {
  buildCatalogHardwareHref,
  buildCatalogWorkbenchHandoff,
  resolveCatalogDeployPlan,
  resolveCatalogModelFromParams,
} from "./catalogPlan";
import { catalogDeployPlanKey, resolveBuiltinCatalogModelFromParams } from "./catalogPlanLite";
import { buildCalculatorReturnToFromDeployAny, parseHardwareDeployOverlayV2 } from "./hardwareDeployOverlay";
import { resolveExperienceBackTarget } from "./qwen-frame";

function paramsOf(href: string) {
  return new URLSearchParams(href.split("?")[1]);
}

function evaluateUrl(params: URLSearchParams) {
  const snap = resolveWorkbenchUrlSnapshot(params, listWorkbenchModelPresets());
  return evaluateWorkbenchDeployment({
    model: snap.modelInput,
    scriptText: snap.scriptText,
    overrides: snap.overridesA,
  });
}

function explore(report: ReturnType<typeof evaluateWorkbenchDeployment>, source?: URLSearchParams) {
  const params = paramsOf(buildModelCatalogHref(report, { preserveParams: source }));
  const { model } = resolveCatalogModelFromParams(params);
  const plan = resolveCatalogDeployPlan(model, params);
  const hardware = paramsOf(buildCatalogHardwareHref(model, plan, Number(params.get("rank")), params)!);
  const overlay = parseHardwareDeployOverlayV2(hardware.get("deploy"));
  expect(overlay).not.toBeNull();
  return {
    plan,
    overlay,
    hardware,
    params,
    direct: paramsOf(buildCatalogWorkbenchHandoff(model, plan, params).href),
    viaHardware: paramsOf(buildCalculatorReturnToFromDeployAny(overlay!, hardware)),
  };
}

describe("模型图谱与工作台部署上下文", () => {
  it("未知连接器和独立阻断原因经硬件返回后仍禁止仿真，保留网关、带宽和长上下文许可", () => {
    const source = new URLSearchParams(
      "preset=qwen3-8b&tp=8&dp=1&topology=pd&pool=decode&rank=7&d.tp=8&d.dp=1&pdGatewayApiReplicas=3&payloadGiBps=14&connector=UnknownKv&allowLongLen=1&maxLen=8192",
    );
    source.set("wb.blockers", JSON.stringify(["未建模参数"]));
    const original = evaluateUrl(source);
    expect(original.canSimulateLive).toBe(false);
    const { viaHardware, direct, overlay, hardware } = explore(original, source);
    expect(overlay?.calc?.rawConnector).toBe("UnknownKv");
    expect(overlay?.pdCrossBlocked).toBe(true);
    const back = resolveExperienceBackTarget(hardware);
    expect(back.deploymentNotice).toContain("UnknownKv 不受支持");
    expect(paramsOf(back.to).get("pool")).toBe("decode");
    expect(paramsOf(back.to).get("rank")).toBe("7");
    for (const link of [viaHardware, direct]) {
      expect(link.get("connector")).toBe("UnknownKv");
      expect(parseV25UrlParams(link).connector).toBe("UnknownKv");
      const after = evaluateUrl(link);
      expect(after.effectiveConfig).toMatchObject({
        exportBlockReasons: original.effectiveConfig.exportBlockReasons,
        allowLongMaxModelLen: true,
        pdGatewayApiReplicas: 3,
        payloadGiBps: 14,
      });
      expect(after.canSimulateLive).toBe(false);
    }
  });

  it("混部三副本与显式关闭的 MTP 不会被硬件页旧投机配置覆盖", () => {
    const source = new URLSearchParams(
      'preset=glm-5-3-flash&tp=8&dp=2&ep=1&precision=w8a8_dynamic&replicas=3&specTokens=0&specConfig={"method":"mtp","num_speculative_tokens":3}',
    );
    const original = evaluateUrl(source);
    const { viaHardware, direct, plan } = explore(original, source);
    expect(plan.inputSummary.numSpecTokens).toBe(0);
    for (const link of [viaHardware, direct]) {
      expect(link.get("specTokens")).toBe("0");
      expect(link.has("specConfig")).toBe(false);
      expect(link.get("replicas")).toBe("3");
      const after = evaluateUrl(link);
      expect(after.primaryPlan.weightAnatomy.specDraftBytes).toBe(0);
      expect(after.primaryPlan.weightAnatomy.totalPointBytes).toBe(
        original.primaryPlan.weightAnatomy.totalPointBytes,
      );
      expect(after.canSimulateLive).toBe(original.canSimulateLive);
    }
  });

  it.each(["mixed", "pd"] as const)("显式零优先于旧配置，%s 两条硬件入口均关闭投机", (topology) => {
    const report = evaluateWorkbenchDeployment({
      model: { presetId: "glm-5-3-flash" },
      overrides: {
        topology,
        tpSize: 8,
        numSpecTokens: 0,
        decodeNumSpecTokens: 0,
        speculativeConfig: { method: "mtp", num_speculative_tokens: 3 },
      },
    });
    const native = new URLSearchParams(buildNativeHardwareOverlayParams(report)!);
    const overlay = parseHardwareDeployOverlayV2(native.get("deploy"));
    const { viaHardware } = explore(report);
    for (const link of [viaHardware, paramsOf(buildCalculatorReturnToFromDeployAny(overlay!, native))]) {
      expect(link.get(topology === "pd" ? "d.specTokens" : "specTokens")).toBe("0");
      expect(link.has("specConfig")).toBe(false);
    }
  });

  it("挑战预设 TP16 的显式空版本保持解绑，不恢复默认 ModelSlim 量化图", () => {
    const report = evaluateWorkbenchDeployment({
      model: { presetId: GLM52_CHALLENGE_ID },
      overrides: { weightRevision: "", tpSize: 16, dpSize: 1, weightPrecision: "w8a8_dynamic" },
    });
    const { params, plan, direct, viaHardware } = explore(report);
    expect(report.primaryPlan.weightAnatomy.totalPointBytes).toBe(49_385_574_912);
    expect(params.get("weightRev")).toBe("");
    expect(plan.weightAnatomy.totalPointBytes).toBe(49_385_574_912);
    for (const link of [direct, viaHardware]) {
      expect(parseV25UrlParams(link).initialOverridesA.weightRevision).toBe("");
      expect(evaluateUrl(link).primaryPlan.weightAnatomy.totalPointBytes).toBe(49_385_574_912);
    }
  });

  it("双池分别保留物理设备顺序，逻辑 Rank 不等于卡槽序号", () => {
    const report = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        tpSize: 2,
        dpSize: 1,
        visibleDevices: [4, 1],
        decodeVisibleDevices: [15, 2],
      },
    });
    const { plan, direct, viaHardware, overlay } = explore(report, new URLSearchParams("pool=decode"));
    expect(plan.placement.order).toEqual([15, 2]);
    expect(overlay?.prefill?.visibleDevices).toEqual([4, 1]);
    expect(overlay?.decode?.visibleDevices).toEqual([15, 2]);
    for (const link of [direct, viaHardware]) {
      expect(parseV25UrlParams(link).initialOverridesA).toMatchObject({
        visibleDevices: [4, 1],
        decodeVisibleDevices: [15, 2],
      });
    }
  });

  it("模型库残留的旧工作台快照不能覆盖硬件页返回的当前部署与阻断条件", () => {
    const params = new URLSearchParams(
      "id=qwen3-8b&tp=2&wb.cfg=stale&wb.v=25&load.input=1024&load.unlisted=foo&topology=pd&connector=UnknownKv",
    );
    const { model } = resolveCatalogModelFromParams(params);
    const plan = resolveCatalogDeployPlan(model, params);
    const hardware = paramsOf(buildCatalogHardwareHref(model, plan, 1, params)!);
    expect(hardware.has("studio")).toBe(false);
    expect(hardware.has("load.unlisted")).toBe(false);
    const back = paramsOf(resolveExperienceBackTarget(hardware).to);
    expect(back.get("load.input")).toBe("1024");
    expect(back.get("tp")).toBe("2");
    expect(back.get("connector")).toBe("UnknownKv");
    expect(evaluateUrl(back).canSimulateLive).toBe(false);
  });

  it("外部负载只往返四个经过边界校验的字段", () => {
    const source = new URLSearchParams(
      "preset=qwen3-8b&load.input=2048&load.output=256&load.concurrency=16&load.qps=3.5&load.token=private",
    );
    const report = evaluateUrl(source);
    const { params, direct, viaHardware } = explore(report, source);
    for (const link of [params, direct, viaHardware]) {
      expect(parseV25UrlParams(link).externalWorkload).toEqual({
        inputTokens: 2048,
        outputTokens: 256,
        concurrency: 16,
        qps: 3.5,
      });
      expect(link.has("load.token")).toBe(false);
    }
    const invalid = new URLSearchParams(
      "load.input=0&load.output=1048577&load.concurrency=1.2&load.qps=Infinity&load.other=1",
    );
    expect(buildModelCatalogHref(report, { preserveParams: invalid })).not.toContain("load.");
  });

  it("GLM-5.2 挑战模型保持真实的单遍结构与量化描述，不加入公开预设", () => {
    const params = new URLSearchParams({ id: GLM52_CHALLENGE_ID });
    const { model, error } = resolveCatalogModelFromParams(params);
    expect(error).toBe("");
    expect(model.id).toBe(GLM52_CHALLENGE_ID);
    expect(model.spec).toBe(GLM52_MODEL_SPEC);
    expect(model.source.quantPrecisionMap).toBe(GLM52_QUANT_PRECISION_MAP);
    expect(catalog).toHaveLength(18);
    expect(getCatalogModel(GLM52_CHALLENGE_ID)).toBeUndefined();
    const handoff = buildCatalogWorkbenchHandoff(model, resolveCatalogDeployPlan(model, params), params);
    expect(paramsOf(handoff.href).get("preset")).toBe(GLM52_CHALLENGE_ID);
  });

  it("Decode Rank 15 使用 16 Rank 的 D 池求解，同时保留 4 Rank 的 P 池", () => {
    const params = new URLSearchParams(
      "id=qwen3.5-397b-a17b&topology=pd&tp=4&dp=1&pp=1&pool=decode&rank=15&d.tp=8&d.dp=2&d.card=950dt-128g&d.u=0.73&d.hbm=120&d.maxSeqs=28&d.batchTokens=3072&d.eager=1",
    );
    const { model } = resolveCatalogModelFromParams(params);
    const plan = resolveCatalogDeployPlan(model, params);
    expect(plan.fourQuestions.q2Capacity.currentTotalCards).toBe(16);
    expect(plan.card.id).toBe("950dt-128g");
    expect(plan.inputSummary).toMatchObject({
      gpuMemoryUtilization: 0.73,
      totalDeviceGiB: 120,
      maxNumSeqs: 28,
      maxNumBatchedTokens: 3072,
      cudagraphMode: "NONE",
      enforceEager: true,
    });
    const restored = parseV25UrlParams(paramsOf(buildCatalogWorkbenchHandoff(model, plan, params, 15).href));
    expect(restored.initialPool).toBe("decode");
    expect(restored.initialRank).toBe(15);
    expect(restored.initialOverridesA).toMatchObject({
      tpSize: 4,
      dpSize: 1,
      decodeTpSize: 8,
      decodeDpSize: 2,
      decodeCardId: "950dt-128g",
    });
  });

  it("有效的显存、调度、图模式参数驱动求解", () => {
    const params = new URLSearchParams(
      "id=qwen3.5-397b-a17b&dp=1&u=0.82&hbm=60.96&batchTokens=4096&maxSeqs=32&cudagraph=FULL_DECODE_ONLY&eager=0",
    );
    const { model } = resolveCatalogModelFromParams(params);
    const plan = resolveCatalogDeployPlan(model, params);
    expect(plan.inputSummary).toMatchObject({
      dpSize: 1,
      gpuMemoryUtilization: 0.82,
      totalDeviceGiB: 60.96,
      maxNumBatchedTokens: 4096,
      maxNumSeqs: 32,
      cudagraphMode: "FULL_DECODE_ONLY",
      enforceEager: false,
    });
  });

  it("旧 specMethod 转换为工作台识别的 specConfig，保留权重版本与布局", () => {
    const params = new URLSearchParams(
      "id=qwen3.5-397b-a17b&specTokens=3&specMethod=ngram&weightRev=frozen&nz=0&bs=64",
    );
    const { model } = resolveCatalogModelFromParams(params);
    const plan = resolveCatalogDeployPlan(model, params);
    const restored = parseV25UrlParams(paramsOf(buildCatalogWorkbenchHandoff(model, plan, params).href));
    expect(restored.initialOverridesA).toMatchObject({
      numSpecTokens: 3,
      speculativeConfig: { method: "ngram" },
      weightRevision: "frozen",
      weightNzMode: 0,
      blockSize: 64,
    });
  });

  it("工作台徽标区分 GDN 与 KDA", () => {
    const options = listWorkbenchModelPresets();
    expect(options.find((item) => item.id === "qwen3.5-397b-a17b")?.badge).toContain("GDN");
    expect(options.find((item) => item.id === "qwen4-35b-a3b")?.badge).toContain("QSA");
  });

  it.each([GLM52_CHALLENGE_ID, "qwen3.5-397b-a17b", "deepseek-v4-1-flash"])(
    "%s 从工作台进入时显式携带 DP1、关闭的 EP 和 Rank 0",
    (presetId) => {
      const report = evaluateWorkbenchDeployment({
        model: { presetId },
        overrides: { tpSize: 4, dpSize: 1, ppSize: 1, enableEp: false },
      });
      const params = paramsOf(buildModelCatalogHref(report, { selectedRank: 0 }));
      expect(Object.fromEntries(params)).toMatchObject({
        id: presetId,
        tp: "4",
        pp: "1",
        pcp: "1",
        dcp: "1",
        dp: "1",
        ep: "0",
        rank: "0",
      });
      const { model } = resolveCatalogModelFromParams(params);
      const plan = resolveCatalogDeployPlan(model, params);
      expect(plan.inputSummary).toMatchObject({ dpSize: 1, enableEp: false });
      const restored = paramsOf(buildCatalogWorkbenchHandoff(model, plan, params).href);
      expect(restored.get("preset")).toBe(presetId);
      expect(restored.get("rank")).toBe("0");
      expect(restored.get("weightRev")).toBe(report.effectiveConfig.weightRevision ?? null);
      params.delete("dp");
      expect(resolveCatalogDeployPlan(model, params).inputSummary.dpSize).toBe(1);
    },
  );

  it("真实工作台配置 → 自定义 12 层模型 → 工作台", () => {
    const configJson = JSON.stringify({
      model_type: "qwen3",
      hidden_size: 2048,
      intermediate_size: 6144,
      num_hidden_layers: 12,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      vocab_size: 151936,
    });
    const report = evaluateWorkbenchDeployment({ model: { configJson, displayName: "Custom12L" } });
    const params = paramsOf(buildModelCatalogHref(report));
    const { model, error } = resolveCatalogModelFromParams(params);
    expect(error).toBe("");
    expect(model.spec.numLayers).toBe(12);
    expect(model.name).toBe("Custom12L");
    const plan = resolveCatalogDeployPlan(model, params);
    const restored = parseV25UrlParams(paramsOf(buildCatalogWorkbenchHandoff(model, plan, params).href));
    expect(JSON.parse(restored.customModelJson!)).toMatchObject({ num_hidden_layers: 12 });

    const oversized = {
      ...report,
      model: {
        ...report.model,
        source: {
          ...report.model.source,
          rawConfigJson: JSON.stringify({ layer_types: Array(500).fill("full_attention") }),
        },
      },
    };
    const refused = paramsOf(buildModelCatalogHref(oversized));
    expect(refused.get("customModel")).toBeNull();
    expect(resolveBuiltinCatalogModelFromParams(new URLSearchParams("customModel=")).blocked).toBe(true);
    for (const source of [
      refused,
      new URLSearchParams("id=local-expired"),
      new URLSearchParams("customModel="),
      new URLSearchParams("customModel=invalid"),
    ]) {
      expect(resolveCatalogModelFromParams(source).blocked).toBe(true);
    }
  });

  it("P 池不加载投机草稿，D 池正确恢复独立方法、硬件和焦点", () => {
    const report = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-30b-a3b" },
      overrides: {
        topology: "pd",
        tpSize: 4,
        dpSize: 1,
        prefillInstances: 2,
        decodeInstances: 1,
        decodeTpSize: 8,
        decodeDpSize: 2,
        decodeCardId: "950dt-128g",
        decodeNumSpecTokens: 3,
        decodeSpeculativeConfig: { method: "ngram", prompt_lookup_max: 5 },
        weightRevision: "frozen",
        weightNzMode: 0,
        blockSize: 64,
      },
    });
    const params = paramsOf(buildModelCatalogHref(report, { selectedPool: "decode", selectedRank: 15 }));
    const { model } = resolveCatalogModelFromParams(params);
    const plan = resolveCatalogDeployPlan(model, params);
    expect(plan.pdPlan?.prefillPlan.inputSummary.numSpecTokens).toBe(0);
    expect(plan.inputSummary.speculativeConfig).toMatchObject({ method: "ngram", prompt_lookup_max: 5 });
    const hardware = paramsOf(buildCatalogHardwareHref(model, plan, 15, params)!);
    expect(hardware.get("pool")).toBe("decode");
    expect(hardware.get("rank")).toBe("15");
    expect(parseHardwareDeployOverlayV2(hardware.get("deploy"))?.decode?.totalRanks).toBe(16);
    const back = parseV25UrlParams(paramsOf(buildCatalogWorkbenchHandoff(model, plan, params).href));
    const returned = evaluateWorkbenchDeployment({
      model: { presetId: model.id },
      overrides: back.initialOverridesA,
    });
    expect(returned.decodePlan?.inputSummary.speculativeConfig).toEqual(
      report.decodePlan?.inputSummary.speculativeConfig,
    );
    expect(returned.primaryPlan.inputSummary.tpSize).toBe(4);
    expect(returned.decodePlan?.inputSummary.dpSize).toBe(2);
    expect(back.weightRevision).toBe("frozen");
    expect(back.initialOverridesA.blockSize).toBe(64);
  });

  it("部署缓存键区分计算参数和界面焦点", () => {
    const key = (query: string) => catalogDeployPlanKey(new URLSearchParams(query));
    expect(key("tp=4&layer=3&rank=1")).toBe(key("tp=4&layer=12&rank=2&section=layer"));
    for (const field of [
      "pool",
      "d.tp",
      "d.u",
      "u",
      "hbm",
      "maxSeqs",
      "batchTokens",
      "specConfig",
      "weightRev",
      "eager",
      "cudagraph",
    ]) {
      expect(key(`tp=4&${field}=x`)).not.toBe(key("tp=4"));
    }
  });
});
