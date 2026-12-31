import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../sim/modelspec/catalog";
import { buildLayerGraph } from "../../sim/modelspec/graph";
import { resolveCatalogDeployPlan } from "./catalogPlanLite";
import { layerShortcut } from "./LayerBarcode";
import ModelScene from "./ModelScene";
import { buildLayerTensorBlueprint, buildWholeModelLedger } from "./modelBlueprint";

const ds = getCatalogModel("deepseek-v4-1-flash")!;

function renderScene(plan: ReturnType<typeof resolveCatalogDeployPlan>, layer: number, overview: boolean) {
  return renderToStaticMarkup(
    <ModelScene
      m={ds}
      plan={plan}
      graph={buildLayerGraph(ds.spec, layer)}
      layer={layer}
      overview={overview}
      rank={0}
      selected={0}
      expert={null}
      pick={() => {}}
      onSelectRank={() => {}}
      onOpenLayerView={() => {}}
      onOpenCompute={() => {}}
      onLocateHardware={() => {}}
    />,
  );
}

describe("模型蓝图与 Rank 账本", () => {
  it("层号输入框保留原生按键，层按钮支持跳转与复原", () => {
    const keys = { ArrowUp: 4, ArrowDown: 6, Home: 0, End: 42, Escape: 3 };
    const button = Object.assign(new EventTarget(), { tagName: "BUTTON" });
    for (const [key, next] of Object.entries(keys)) {
      expect(layerShortcut({ key, target: button }, 5, 43, 3)).toBe(next);
      for (const tagName of ["INPUT", "TEXTAREA", "SELECT", "DIV"]) {
        const target = Object.assign(new EventTarget(), { tagName, isContentEditable: tagName === "DIV" });
        expect(layerShortcut({ key, target }, 5, 43, 3)).toBeUndefined();
      }
    }
  });

  it("按 TP × PCP 切分首尾段词表，逻辑参数保持不变", () => {
    const m = getCatalogModel("qwen3-8b")!;
    const plan = resolveCatalogDeployPlan(m, new URLSearchParams("tp=2&pcp=2&pp=3&precision=bf16"));
    const stages = [0, 4, 8].map((rank) => buildWholeModelLedger(m, plan, rank));
    const bytes = (m.spec.vocab * m.spec.hidden * 2) / 4;
    expect(stages.map((l) => l.physicalSegments.find((s) => s.id === "embed")?.value ?? 0)).toEqual([
      bytes,
      0,
      bytes,
    ]);
    expect(stages[0]!.physicalSegments.find((s) => s.id === "embed")?.shortLabel).toContain("TP2 × PCP2");
    for (const ledger of stages) expect(ledger.logicalTotalParams).toBe(m.backbone);
  });

  it.each([
    ["a3-die64g", 1024, "128.0 KiB"],
    ["950dt-128g", 544, "68.0 KiB"],
  ] as const)("DSpark L40–42 在 %s 仅保留局部滑窗", (card, bytesPerToken, cap) => {
    const plan = resolveCatalogDeployPlan(ds, new URLSearchParams(`card=${card}&tp=4&pp=1&kv=int8`));
    for (const layer of [40, 41, 42]) {
      const graph = buildLayerGraph(ds.spec, layer);
      const bp = buildLayerTensorBlueprint(ds, plan, graph, layer, 0);
      expect(bp.rankWindow).toEqual({ size: 128, bytesPerToken });
      expect(bp.rankKvBytesPerToken).toBe(0);
      expect(bp.attentionTitle).toBe("SWA");
      expect(bp.ops.some((op) => op.kind === "index")).toBe(false);
      const cache = bp.ops.find((op) => op.id.endsWith(".self_attn.cache"))!;
      expect(cache.name).toBe("滑窗 KV");
      expect(cache.memorySlot?.primaryLabel).toContain("局部滑动窗口");
    }
    const html = renderScene(plan, 40, false);
    expect(html).toContain(`滑窗 128 封顶 ${cap}`);
    expect(html).not.toContain("跨层 KV 源");
  });

  it.each([
    ["tp=4&ep=0&sharedExpertDp=1", "÷TP4"],
    ["tp=1&dp=4&ep=1&sharedExpertDp=1", "全 token 激活"],
    ["tp=4&ep=1&sharedExpertDp=0", "÷TP4"],
    ["tp=4&ep=1&sharedExpertDp=1", "DP 复制"],
  ] as const)("共享专家总览和算子使用实际生效的分片策略 %s", (query, badge) => {
    const plan = resolveCatalogDeployPlan(ds, new URLSearchParams(query));
    const bp = buildLayerTensorBlueprint(ds, plan, buildLayerGraph(ds.spec, 2), 2, 0);
    expect(bp.ops.find((op) => op.id.endsWith(".mlp.shared"))?.shardBadge).toBe(badge);
    const html = renderScene(plan, 2, true);
    expect(html.includes("共享专家 DP")).toBe(badge === "DP 复制");
  });
});
