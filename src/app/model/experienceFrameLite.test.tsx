import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { catalog, getCatalogModel } from "../../sim/modelspec/catalog";
import { ExperiencePage } from "../pages/ExperiencePage";
import {
  buildCatalogHrefFromNative,
  buildModelSwitchTo,
  buildModelTabTo,
  buildNativeTeachingHref,
  resolveCatalogReturn,
  resolveModelEdition,
  resolveQwenVariant,
  withModelStageContext,
} from "./experienceFrameLite";

function query(href: string) {
  return new URL(href, "http://localhost").searchParams;
}

function catalogReturn(params: URLSearchParams) {
  return resolveCatalogReturn({
    params,
    edition: resolveModelEdition(params),
    variant: resolveQwenVariant(params),
  });
}

describe("模型图谱与 3D 数值流的双向交接", () => {
  it("省略默认 L0 的原生模型切换演示架构后仍返回源模型，裸开舞台跟随当前架构", () => {
    const source = new URLSearchParams("catalog=1&id=glm-5-3-flash&weightRev=&tp=8&dp=2&load.qps=3.5");
    const native = query(
      buildNativeTeachingHref(getCatalogModel("glm-5-3-flash")!, { layer: 0, view: 0 }, source),
    );
    expect(native.get("returnCatalogId")).toBe("glm-5-3-flash");
    expect(native.get("returnLayer")).toBe("0");
    const switched = query(
      buildModelSwitchTo({ base: "/model", targetEdition: "qwen3-8b", viewId: "model", params: native }),
    );
    expect(Object.fromEntries(query(catalogReturn(switched).catalogHref))).toEqual({
      ...Object.fromEntries(source),
      layer: "0",
    });
    expect(Object.fromEntries(query(catalogReturn(new URLSearchParams()).catalogHref))).toEqual({
      catalog: "1",
      id: "qwen3-8b",
    });
  });

  it("代表模型切换视图后，保留来源层、对比模型、双池和版本", () => {
    const context = {
      compare: "hy4-flash",
      topology: "pd",
      pool: "decode",
      rank: "15",
      pcp: "1",
      dcp: "1",
      dp: "1",
      ep: "0",
      "d.tp": "8",
      "d.dp": "2",
      "d.ep": "0",
      "d.u": "0.82",
      kv: "int8",
      version: "releases/v0.34.0",
      weightRev: "frozen",
      specConfig: '{"method":"ngram","num_speculative_tokens":3}',
      fromPage: "moe",
      fromAnchor: "router",
    };
    const params = new URLSearchParams({
      returnCatalogId: "deepseek-v4-1-flash",
      returnLayer: "14",
      layer: "3",
      ...context,
    });
    const edition = "glm-5-3-flash";
    const tab = query(buildModelTabTo({ base: "/model", viewId: "arch", edition, params }));
    const back = query(buildCatalogHrefFromNative({ edition, variant: "8b", params: tab }));
    expect(Object.fromEntries(back)).toEqual({
      catalog: "1",
      id: "deepseek-v4-1-flash",
      layer: "14",
      ...context,
    });
  });

  it("18 个预设从两个入口进入相同的教学模型，三款专属模型与十五款代表架构均可返回原层", () => {
    const native = [];
    for (const model of catalog) {
      const params = new URLSearchParams("catalog=1&compare=hy4&card=a3-die64g&dp=1");
      const overview = query(buildNativeTeachingHref(model, { view: 0, layer: 14 }, params));
      const detail = query(buildNativeTeachingHref(model, { view: 3, layer: 14 }, params));
      expect(overview.get("view")).toBe("model");
      expect(detail.get("view")).toBe("play");
      expect(detail.get("model")).toBe(overview.get("model"));
      expect(detail.get("variant")).toBe(overview.get("variant"));
      const { returnLabel, catalogHref } = catalogReturn(detail);
      if (!returnLabel) native.push(model.id);
      else expect(returnLabel).toBe(`${model.name} · L14`);
      expect(Object.fromEntries(query(catalogHref))).toEqual({
        ...Object.fromEntries(params),
        id: model.id,
        layer: "14",
      });
    }
    expect(catalog).toHaveLength(18);
    expect(native.sort()).toEqual(["glm-5-3-flash", "qwen3-30b-a3b", "qwen3-8b"]);
  });

  it("V4.1 从 L0 进入 GLM，舞台内跳转和手动切换 Qwen 变体仍返回 L0", () => {
    const model = getCatalogModel("deepseek-v4-1-flash")!;
    const context = new URLSearchParams("id=deepseek-v4-1-flash&compare=hy4-flash&rank=0&pool=decode&d.ep=0");
    const native = query(buildNativeTeachingHref(model, { view: 1, layer: 0 }, context));
    expect(native.get("model")).toBe("glm-5-3-flash");
    const inner = query(withModelStageContext("/model?model=glm-5-3-flash&view=layer&layer=3", native));
    expect(inner.get("layer")).toBe("3");
    const switched = query(
      buildModelSwitchTo({
        base: "/model",
        targetEdition: "qwen3-8b",
        targetVariant: "30b-a3b",
        viewId: "layer",
        params: inner,
      }),
    );
    expect(Object.fromEntries(query(catalogReturn(switched).catalogHref))).toEqual({
      ...Object.fromEntries(context),
      catalog: "1",
      layer: "0",
    });
  });

  it("3D 页头区分正在演示和来源模型，图谱与剖面分别保留原层", () => {
    const url = buildNativeTeachingHref(getCatalogModel("deepseek-v4-1-flash")!, { view: 1, layer: 14 });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={[url]}>
        <ExperiencePage kind="model" />
      </MemoryRouter>,
    );
    expect(html).toContain("代表架构 3D 教学 · 当前演示 GLM-5.3-Flash");
    expect(html).toContain("返回 DeepSeek-V4.1-Flash · L14 →");
    expect(html).toContain('href="/model?catalog=1&amp;id=deepseek-v4-1-flash&amp;layer=14"');
    expect(html).toContain(
      'href="/model?catalog=1&amp;id=deepseek-v4-1-flash&amp;layer=14&amp;section=layer"',
    );
    const bare = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/model"]}>
        <ExperiencePage kind="model" />
      </MemoryRouter>,
    );
    expect(bare).toContain("Qwen3-8B 模型计算 · 计算演示");
    expect(bare).not.toContain("代表架构");
  });

  it("GLM 草稿层只映射到专属 L45，代表模型的层号不传给 GLM", () => {
    const native = query(buildNativeTeachingHref(getCatalogModel("glm-5-3-flash")!, { view: 0, layer: 45 }));
    expect(native.get("view")).toBe("layer");
    expect(native.get("layer")).toBe("45");
    const example = query(buildNativeTeachingHref(getCatalogModel("glm-5.4")!, { view: 1, layer: 45 }));
    expect(example.has("layer")).toBe(false);
    expect(example.get("returnLayer")).toBe("45");
  });

  it("仅携带已提取的自定义结构，绝不把临时本地 ID 当作可重载模型", () => {
    const compactConfigJson = '{"model_type":"qwen3","num_hidden_layers":12}';
    const model = {
      id: "local-123",
      name: "Custom12L",
      source: { compactConfigJson },
      moe: false,
      spec: { layers: [] },
    };
    const stage = query(buildNativeTeachingHref(model, { view: 2, layer: 11 }));
    const back = query(catalogReturn(stage).catalogHref);
    expect(back.get("customModel")).toBe(compactConfigJson);
    expect(back.get("name")).toBe("Custom12L");
    expect(back.get("id")).toBe("custom-hf-config");
    expect(back.get("layer")).toBe("11");
  });

  it("过滤越界、非部署字段、敏感配置以及无效来源", () => {
    const unsafe = new URLSearchParams({
      "d.tp": "4097",
      "d.unknown": "x",
      "d.specConfig": '{"api_key":"invalid"}',
      returnCatalogId: "local-private",
      compare: "not a model",
      customModel: "{}",
      rank: "-1",
      u: "2",
      cmd: "unused",
      specConfig: "[]",
      fromPage: "../escape",
      fromAnchor: "//example.invalid",
    });
    expect(Object.fromEntries(query(catalogReturn(unsafe).catalogHref))).toEqual({
      catalog: "1",
      id: "qwen3-8b",
    });
  });
});
