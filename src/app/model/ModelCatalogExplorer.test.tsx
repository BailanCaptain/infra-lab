import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL_ID } from "../../sim/modelspec/catalog";
import { getWeightCatalog, isModelslimLoaded, modelslimLoader } from "../../sim/modelspec/modelslim";
import { setGlobalSimJsonLoaderOptionsForTest } from "../../sim/shared/simJsonLoader";
import { CatalogModelPicker, RankLocatorDialog } from "./CatalogModelPicker";
import {
  buildCatalogHardwareHref,
  buildCatalogWorkbenchHandoff,
  importCustomCatalogModel,
  MAX_CATALOG_WORKBENCH_URL_CHARS,
  resolveCatalogDeployPlan,
  resolveCatalogModelFromParams,
} from "./catalogPlan";
import { loadCatalogCheckpoint } from "./catalogPlanLite";
import { buildCatalogHrefFromNative } from "./experienceFrameLite";
import {
  extractPrimaryOverlayPayload,
  isHardwareDeployOverlayV2,
  parseHardwareDeployOverlayAny,
} from "./hardwareDeployOverlay";
import { ModelCatalogExplorer } from "./ModelCatalogExplorer";

describe("ModelCatalogExplorer 与 catalogPlan", () => {
  it("冷启动从公开权重目录加载版本，再次解析使用与热启动相同的量化图", async () => {
    const recipes = getWeightCatalog();
    // The Node loader normally rehydrates synchronously on reset. Exercise the browser path.
    setGlobalSimJsonLoaderOptionsForTest({ fetchImpl: async () => Response.json(recipes) });
    try {
      modelslimLoader.resetForTest();
      const revision = "3121f187149ef2defa15f2b28adad10e272681d9";
      const params = new URLSearchParams({
        id: "glm-5-3-flash",
        weightRev: revision,
        tp: "8",
        dp: "2",
        ep: "1",
        precision: "w8a8_dynamic",
      });
      const weight = () =>
        resolveCatalogDeployPlan(resolveCatalogModelFromParams(params).model, params).weightAnatomy
          .totalPointBytes;
      const cold = weight();
      expect(isModelslimLoaded()).toBe(false);
      expect(loadCatalogCheckpoint("")).toBeUndefined();
      expect(loadCatalogCheckpoint("invalid/revision")).toBeUndefined();
      await loadCatalogCheckpoint(revision);
      expect(isModelslimLoaded()).toBe(true);
      const loaded = weight();
      expect(cold / 2 ** 30).toBeCloseTo(19.606, 3);
      expect(loaded / 2 ** 30).toBeCloseTo(20.254, 3);
      expect(loadCatalogCheckpoint(revision)).toBeUndefined();
      expect(weight()).toBe(loaded);
    } finally {
      setGlobalSimJsonLoaderOptionsForTest(null);
      modelslimLoader.resetForTest();
    }
  });

  it.each(["正在加载部署交接模块…", "自定义配置超过链接长度上限"])(
    "Rank 定位禁用残缺链接并解释原因：%s",
    (reason) => {
      const params = new URLSearchParams("id=qwen3-8b&tp=2&dpLocal=1&visibleDevices=15,2");
      const plan = resolveCatalogDeployPlan(resolveCatalogModelFromParams(params).model, params);
      const html = renderToStaticMarkup(
        <MemoryRouter>
          <RankLocatorDialog
            plan={plan}
            rank={0}
            hardwareHref={null}
            workbenchHref={null}
            workbenchNotice={reason}
            onSelectRank={() => {}}
            onClose={() => {}}
          />
        </MemoryRouter>,
      );
      expect(html).not.toContain("href=");
      expect(html.match(/disabled=""/g)).toHaveLength(2);
      expect(html).toContain(reason);
      expect(html).toContain("R0 · 节点 0 · 卡 7 · Die 1");
      expect(html).toMatch(/卡 1<\/span><div><button[^>]*>R1<\/button>/);
      expect(html).toMatch(/卡 7<\/span><div><span><small>空闲<\/small><\/span><button[^>]*>R0<\/button>/);
    },
  );

  it("resolveCatalogModelFromParams 正确解析默认模型、id/preset、别名、自定义 config.json 与非法兜底", () => {
    const def = resolveCatalogModelFromParams(new URLSearchParams("catalog=1"));
    expect(def.model.id).toBe(DEFAULT_MODEL_ID);
    expect(def.error).toBe("");

    const ds = resolveCatalogModelFromParams(new URLSearchParams("catalog=1&id=deepseek-v4-1-flash"));
    expect(ds.model.id).toBe("deepseek-v4-1-flash");
    expect(ds.error).toBe("");

    const qwen8b = resolveCatalogModelFromParams(new URLSearchParams("catalog=1&preset=qwen3-8b"));
    expect(qwen8b.model.id).toBe("qwen3-8b");

    const glmAlias = resolveCatalogModelFromParams(new URLSearchParams("catalog=1&id=glm"));
    expect(glmAlias.model.id).toBe("glm-5-3-flash");

    const unknown = resolveCatalogModelFromParams(new URLSearchParams("catalog=1&id=not-a-model"));
    expect(unknown.model.id).toBe(DEFAULT_MODEL_ID);
    expect(unknown.error).toContain("not-a-model");

    const customJson = JSON.stringify({
      model_type: "qwen3",
      hidden_size: 2048,
      intermediate_size: 6144,
      num_hidden_layers: 12,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      vocab_size: 151936,
    });
    const custom = resolveCatalogModelFromParams(
      new URLSearchParams(`catalog=1&customModel=${encodeURIComponent(customJson)}&name=MyCustomQwen`),
    );
    expect(custom.error).toBe("");
    expect(custom.model.name).toBe("MyCustomQwen");
    expect(custom.model.spec.numLayers).toBe(12);
  });

  it("resolveCatalogDeployPlan 为默认旗舰模型给出 TP4×DP2+EP 并支持 URL 参数覆盖", () => {
    const { model: defModel } = resolveCatalogModelFromParams(new URLSearchParams("catalog=1"));
    const defPlan = resolveCatalogDeployPlan(defModel, new URLSearchParams("catalog=1"));
    expect(defPlan.inputSummary.tpSize).toBe(4);
    expect(defPlan.inputSummary.dpSize).toBe(2);
    expect(defPlan.inputSummary.enableEp).toBe(true);
    expect(defPlan.fourQuestions.q2Capacity.currentTotalCards).toBe(8);

    const { model: qwen8b } = resolveCatalogModelFromParams(new URLSearchParams("catalog=1&id=qwen3-8b"));
    const overridePlan = resolveCatalogDeployPlan(
      qwen8b,
      new URLSearchParams("catalog=1&id=qwen3-8b&card=a2-64g&tp=2&ep=0"),
    );
    expect(overridePlan.card.id).toBe("a2-64g");
    expect(overridePlan.inputSummary.tpSize).toBe(2);
    expect(overridePlan.inputSummary.enableEp).toBe(false);
  });

  it("importCustomCatalogModel 拒绝非法 JSON 并接受标准 HF config.json", () => {
    expect(() => importCustomCatalogModel("{not json")).toThrow();
    const imported = importCustomCatalogModel(
      JSON.stringify({
        model_type: "qwen3",
        hidden_size: 1024,
        intermediate_size: 3072,
        num_hidden_layers: 8,
        num_attention_heads: 8,
        num_key_value_heads: 2,
        vocab_size: 32000,
      }),
      "TinyTestModel",
    );
    expect(imported.name).toBe("TinyTestModel");
    expect(imported.spec.numLayers).toBe(8);
  });

  it("P2-15: 24-rank 目录部署与自定义 12 层模型生成无损带入工作台链接与带部署透视的 3D 硬件链接", () => {
    const rawParams = new URLSearchParams(
      "catalog=1&id=qwen3-30b-a3b&card=a3-die64g&tp=4&dp=3&pp=2&ep=1&rank=23&fromPage=moe&fromAnchor=ep-layout",
    );
    const { model } = resolveCatalogModelFromParams(rawParams);
    const plan = resolveCatalogDeployPlan(model, rawParams);
    expect(plan.fourQuestions.q2Capacity.currentTotalCards).toBe(24);

    const handoff = buildCatalogWorkbenchHandoff(model, plan, rawParams, 23);
    expect(handoff.customModelOversized).toBe(false);
    const wbParams = new URLSearchParams(handoff.href.slice("/tools?".length));
    expect(wbParams.get("preset")).toBe("qwen3-30b-a3b");
    expect(wbParams.get("card")).toBe("a3-die64g");
    expect(wbParams.get("precision")).toBe(plan.inputSummary.weightPrecision);
    expect(wbParams.get("tp")).toBe("4");
    expect(wbParams.get("pp")).toBe("2");
    expect(wbParams.get("dp")).toBe("3");
    expect(wbParams.get("ep")).toBe("1");
    expect(wbParams.get("maxLen")).toBe(String(plan.inputSummary.maxModelLen));
    expect(wbParams.get("rank")).toBe("23");
    expect(wbParams.get("fromPage")).toBe("moe");
    expect(wbParams.get("fromAnchor")).toBe("ep-layout");

    // Rank locator -> 3D hardware stage link preserves full V2 deployment overlay (with per-stage ppStageBars), level=2, rank=23, and node=1
    const hwHref = buildCatalogHardwareHref(model, plan, 23, rawParams)!;
    expect(hwHref.startsWith("/hardware?")).toBe(true);
    const hwParams = new URLSearchParams(hwHref.slice("/hardware?".length));
    expect(hwParams.get("level")).toBe("2");
    expect(hwParams.get("rank")).toBe("23");
    expect(hwParams.get("node")).toBe("1");
    expect(hwParams.get("fromPage")).toBe("moe");
    const parsedAny = parseHardwareDeployOverlayAny(hwParams.get("deploy"));
    expect(parsedAny).not.toBeNull();
    expect(isHardwareDeployOverlayV2(parsedAny!)).toBe(true);
    const parsedOverlay = extractPrimaryOverlayPayload(parsedAny!);
    expect(parsedOverlay).toMatchObject({
      modelKey: "qwen3-30b-a3b",
      cardId: "a3-die64g",
      tp: 4,
      pp: 2,
      dp: 3,
      ep: true,
      totalRanks: 24,
    });
    if (isHardwareDeployOverlayV2(parsedAny!)) {
      expect(parsedAny.pool?.ppStageBars?.length).toBe(2);
      expect(parsedAny.calc?.presetId).toBe("qwen3-30b-a3b");
    }

    // Custom 12-layer model preserves customModel + deployment overrides within 3,600-char budget
    const custom12 = importCustomCatalogModel(
      JSON.stringify({
        model_type: "qwen3",
        hidden_size: 2048,
        intermediate_size: 6144,
        num_hidden_layers: 12,
        num_attention_heads: 16,
        num_key_value_heads: 4,
        vocab_size: 151936,
      }),
      "Custom12L",
    );
    const customPlan = resolveCatalogDeployPlan(custom12, new URLSearchParams("card=a2-64g&tp=2"));
    const customHandoff = buildCatalogWorkbenchHandoff(custom12, customPlan);
    expect(customHandoff.customModelOversized).toBe(false);
    expect(customHandoff.href.length).toBeLessThanOrEqual(MAX_CATALOG_WORKBENCH_URL_CHARS);
    const customWbParams = new URLSearchParams(customHandoff.href.slice("/tools?".length));
    expect(customWbParams.get("preset")).toBeNull();
    expect(customWbParams.get("card")).toBe("a2-64g");
    expect(customWbParams.get("tp")).toBe("2");
    const decodedCustom = JSON.parse(customWbParams.get("customModel")!) as Record<string, unknown>;
    expect(decodedCustom.num_hidden_layers).toBe(12);
    expect(decodedCustom.model_type).toBe("qwen3");

    // Oversized custom model (> 3,600 URL chars) honestly falls back to /tools with explicit notice
    const oversizedModel = {
      ...custom12,
      source: {
        ...custom12.source,
        compactConfigJson: JSON.stringify({
          model_type: "qwen3",
          hidden_size: 2048,
          intermediate_size: 6144,
          num_hidden_layers: 12,
          num_attention_heads: 16,
          num_key_value_heads: 4,
          vocab_size: 151936,
          layer_types: Array.from({ length: 300 }, () => "full_attention"),
        }),
      },
    };
    const oversizedHandoff = buildCatalogWorkbenchHandoff(oversizedModel, customPlan);
    expect(oversizedHandoff.customModelOversized).toBe(true);
    expect(oversizedHandoff.href).toBe("/tools");
    expect(oversizedHandoff.notice).toContain("重新粘贴");
    expect(buildCatalogHardwareHref(oversizedModel, customPlan, 0)).toBeNull();
  });

  it("SSR 渲染保留 catalog-explorer、教学模型链接、无损带入工作台链接与无障碍按钮组语义", () => {
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ["/model?catalog=1&id=qwen3-30b-a3b&card=a3-die64g&tp=4&dp=3&pp=2&ep=1&rank=23"] },
        createElement(ModelCatalogExplorer),
      ),
    );
    expect(html).toContain('data-testid="catalog-explorer"');
    expect(html).toContain('data-native-teaching="true"');
    expect(html).toContain("3D 逐层教学模型");
    expect(html).toContain(
      'href="/model?model=qwen3-8b&amp;variant=30b-a3b&amp;view=model&amp;card=a3-die64g&amp;tp=4&amp;pp=2&amp;dp=3&amp;ep=1&amp;rank=23&amp;returnCatalogId=qwen3-30b-a3b&amp;returnName=Qwen3-30B-A3B&amp;returnLayer=0"',
    );
    expect(html).toContain("preset=qwen3-30b-a3b");
    expect(html).toContain("card=a3-die64g");
    expect(html).toContain("tp=4");
    expect(html).toContain("pp=2");
    expect(html).toContain("dp=3");
    expect(html).toContain("ep=1");
    expect(html).toContain("rank=23");
    expect(html).toContain("带入工作台");
    expect(html).not.toContain("tab=calculator");

    // Picker uses accessible button groups (no incomplete tablist/listbox roles)
    const { model } = resolveCatalogModelFromParams(new URLSearchParams("catalog=1&id=qwen3-8b"));
    const pickerHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {},
        createElement(CatalogModelPicker, {
          current: model,
          imported: [],
          onSelect: () => {},
          onClose: () => {},
        }),
      ),
    );
    expect(pickerHtml).not.toContain('role="tablist"');
    expect(pickerHtml).not.toContain('role="listbox"');
    expect(pickerHtml).toContain('aria-label="模型来源"');
    expect(pickerHtml).toContain('aria-pressed="true"');

    // GLM-5.3-Flash L45 MTP draft layer renders exact 7.43B (with adapter weights) and preserves layer=45 in native link
    const glmL45Html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ["/model?catalog=1&id=glm-5-3-flash&layer=45"] },
        createElement(ModelCatalogExplorer),
      ),
    );
    expect(glmL45Html).toContain("7.43B");
    expect(glmL45Html).toContain("MTP 草稿层");
    expect(glmL45Html).toContain("model=glm-5-3-flash&amp;view=layer&amp;layer=45");

    // Qwen3-VL-8B-Instruct renders 1-click ViT + EC-Cache toggle and preserves ?vit=1 in Workbench handoff
    const qwenVlParams = new URLSearchParams("catalog=1&id=qwen3-vl-8b-instruct&vit=1");
    const { model: qwenVl } = resolveCatalogModelFromParams(qwenVlParams);
    expect(qwenVl.id).toBe("qwen3-vl-8b-instruct");
    const qwenVlPlan = resolveCatalogDeployPlan(qwenVl, qwenVlParams);
    expect(qwenVlPlan.visionEncoderAvailable).toBe(true);
    expect(qwenVlPlan.inputSummary.includeVisionEncoder).toBe(true);
    expect(qwenVlPlan.visionEncoderLedger?.includedInBudget).toBe(true);
    const qwenVlHandoff = buildCatalogWorkbenchHandoff(qwenVl, qwenVlPlan, qwenVlParams, 0);
    expect(qwenVlHandoff.href).toContain("vit=1");

    const qwenVlHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ["/model?catalog=1&id=qwen3-vl-8b-instruct&vit=1"] },
        createElement(ModelCatalogExplorer),
      ),
    );
    expect(qwenVlHtml).toContain('data-testid="catalog-vlm-vit-toggle"');
    expect(qwenVlHtml).toContain("含视觉编码器 (ViT + EC-Cache)");
    expect(qwenVlHtml).toContain("vit=1");

    // P2-7: Non-native catalog model exposes honest representative-architecture 3D label + returnCatalogId round-trip
    const nonNativeHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {
          initialEntries: [
            "/model?catalog=1&id=qwen3-32b&card=a2-64g&precision=w8a8_dynamic&tp=2&pp=1&dp=1&ep=0&rank=1&layer=5&fromPage=gqa&fromAnchor=sec",
          ],
        },
        createElement(ModelCatalogExplorer),
      ),
    );
    expect(nonNativeHtml).toContain('data-fallback="true"');
    expect(nonNativeHtml).toContain("代表架构 3D 教学");
    const linkMatch = /href="(\/model\?[^"]+returnCatalogId=qwen3-32b[^"]*)"/.exec(nonNativeHtml);
    expect(linkMatch).not.toBeNull();
    const nativeQuery = new URLSearchParams(linkMatch![1]!.slice("/model?".length).replace(/&amp;/g, "&"));
    expect(nativeQuery.get("returnCatalogId")).toBe("qwen3-32b");
    expect(nativeQuery.get("card")).toBe("a2-64g");
    expect(nativeQuery.get("precision")).toBe("w8a8_dynamic");
    expect(nativeQuery.get("tp")).toBe("2");
    expect(nativeQuery.get("rank")).toBe("1");
    expect(nativeQuery.get("returnLayer")).toBe("5");
    expect(nativeQuery.get("fromPage")).toBe("gqa");
    expect(nativeQuery.get("fromAnchor")).toBe("sec");

    const returnedHref = buildCatalogHrefFromNative({
      edition: "qwen3-8b",
      variant: "8b",
      params: nativeQuery,
    });
    const returnedSp = new URLSearchParams(returnedHref.slice("/model?".length));
    expect(returnedSp.get("catalog")).toBe("1");
    expect(returnedSp.get("id")).toBe("qwen3-32b");
    expect(returnedSp.get("card")).toBe("a2-64g");
    expect(returnedSp.get("precision")).toBe("w8a8_dynamic");
    expect(returnedSp.get("tp")).toBe("2");
    expect(returnedSp.get("rank")).toBe("1");
    expect(returnedSp.get("layer")).toBe("5");
    expect(returnedSp.get("fromPage")).toBe("gqa");
    expect(returnedSp.get("fromAnchor")).toBe("sec");

    // Gate #6: Legacy removed preset ?id=qwen3-14b cleanly redirects to qwen3-8b with visible notice
    const redirectedHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ["/model?catalog=1&id=qwen3-14b"] },
        createElement(ModelCatalogExplorer),
      ),
    );
    expect(redirectedHtml).toContain("qwen3-14b");
    expect(redirectedHtml).toContain("qwen3-8b");
    expect(redirectedHtml).toContain("已自动重定向");

    // GPT P3-2: ?customModel= deep link gates built-in model handoff links while lazy catalogPlan resolves
    const customParam = encodeURIComponent(
      JSON.stringify({
        model_type: "qwen3",
        hidden_size: 2048,
        intermediate_size: 6144,
        num_hidden_layers: 12,
        num_attention_heads: 16,
        num_key_value_heads: 4,
        vocab_size: 151936,
      }),
    );
    const pendingCustomHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: [`/model?catalog=1&customModel=${customParam}&name=Custom12L`] },
        createElement(ModelCatalogExplorer),
      ),
    );
    expect(pendingCustomHtml).toContain("解析中…");
    expect(pendingCustomHtml).not.toContain('href="/tools?preset=');
  });
});
