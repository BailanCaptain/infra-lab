import { describe, expect, it } from "vitest";
import { catalog, getCatalogModel } from "../../sim/modelspec/catalog";
import {
  GLM52_CHALLENGE_ID,
  GLM52_MODEL_SPEC,
  GLM52_QUANT_PRECISION_MAP,
} from "../../sim/pareto/a3/glm52ChallengePreset";
import { parseV25UrlParams } from "../tools/workbench/v25/shell/urlCodecV25";
import {
  buildModelCatalogHref,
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
import { parseHardwareDeployOverlayV2 } from "./hardwareDeployOverlay";

function paramsOf(href: string) {
  return new URLSearchParams(href.split("?")[1]);
}

describe("模型图谱与工作台部署上下文", () => {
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
    const hardware = paramsOf(buildCatalogHardwareHref(model, plan, 15, params));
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
