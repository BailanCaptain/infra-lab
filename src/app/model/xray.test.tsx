import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../sim/modelspec/catalog";
import { buildLayerGraph } from "../../sim/modelspec/graph";
import { resolveCatalogDeployPlan } from "./catalogPlanLite";
import { ModelCatalogExplorer } from "./ModelCatalogExplorer";
import { buildArchitectureSpine, buildLayerTensorBlueprint, buildWholeModelLedger } from "./modelBlueprint";

describe("X-Ray 图谱口径", () => {
  it("旧工作台只传完整部署参数时阻断默认模型回填，保留普通目录入口", () => {
    const render = (query: string) =>
      renderToStaticMarkup(
        <MemoryRouter initialEntries={[`/model?catalog=1&${query}`]}>
          <ModelCatalogExplorer />
        </MemoryRouter>,
      );
    const missing = render(
      "card=a3-die64g&precision=w8a8&tp=4&ep=1&maxLen=8192&batchTokens=8192&maxSeqs=64&u=0.9",
    );
    expect(missing).toContain("部署链接缺少模型身份");
    expect(missing).not.toContain("qwen3.5-397b-a17b");
    expect(missing).not.toContain("/tools?");
    expect(render("")).toContain("qwen3.5-397b-a17b");
    expect(render("tp=4&dp=1")).toContain("qwen3.5-397b-a17b");
  });
  it.each([
    ["hy4-flash", "card=a3-die64g", 14592],
    ["deepseek-v4-1-flash", "card=950dt-128g", 970],
    ["deepseek-v4-1-flash", "card=a3-die64g&kv=int8", 2885],
  ] as const)("%s 在 %s 的长期斜率排除滑窗并使用实际缓存 ABI", (id, query, expected) => {
    const m = getCatalogModel(id)!;
    const plan = resolveCatalogDeployPlan(m, new URLSearchParams(query));
    expect(buildWholeModelLedger(m, plan, 0).logicalKvBytesPerToken).toBe(expected);
    if (id === "hy4-flash") {
      const bp = buildLayerTensorBlueprint(m, plan, buildLayerGraph(m.spec, 2), 2, 0);
      expect(bp.rankKvBytesPerToken).toBe(0);
      expect(bp.rankWindow?.size).toBe(512);
    }
  });
  it("保留 IndexCache 生成/复用节奏，普通 MTP 无候选上限推断", () => {
    expect(buildArchitectureSpine(getCatalogModel("hy4")!.spec).motifs.length).toBeGreaterThan(2);
    expect(buildArchitectureSpine(getCatalogModel("glm-5.4")!.spec).draft?.maxDraftTokens).toBeNull();
  });
  it("MLA 主缓存槽按 512 和 64 的维度线性绘制", () => {
    const m = getCatalogModel("deepseek-v3-mla")!;
    const plan = resolveCatalogDeployPlan(m, new URLSearchParams());
    const bp = buildLayerTensorBlueprint(m, plan, buildLayerGraph(m.spec, 0), 0, 0);
    const slot = bp.ops.find((o) => o.memorySlot?.kind === "kv_mla")!.memorySlot!;
    expect(slot.slotSegments.map((s) => s.flex)).toEqual([512, 64]);
  });
  it("同尺对照保留 40K 上限并对超限值使用外推标记", async () => {
    const stream = await renderToReadableStream(
      <MemoryRouter initialEntries={["/model?catalog=1&id=qwen3-8b&compare=qwen3.5-397b-a17b"]}>
        <ModelCatalogExplorer />
      </MemoryRouter>,
    );
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain("40K");
    expect(html).toContain("外推");
    expect(html.match(/data-scale-bytes="19327352832"/g)).toHaveLength(4);
  });
});
