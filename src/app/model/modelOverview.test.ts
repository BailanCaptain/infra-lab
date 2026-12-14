import { expect, it } from "vitest";
import { catalog, getCatalogModel, type Model } from "../../sim/modelspec/catalog";
import { buildLayerGraph } from "../../sim/modelspec/graph";
import { parseHfConfig } from "../../sim/modelspec/parseHfConfig";
import { inks, layerParts, modelParts } from "./tensorGeometry";

const qwen = catalog.find((c) => c.name.includes("397B"))!;
const deepseek = getCatalogModel("deepseek-v4-1-flash")!;
function inspect(m: Model, index: number, expert: number | null = null) {
  const graph = buildLayerGraph(m.spec, index);
  const layer = m.spec.layers[index]!;
  const scene = modelParts(
    {
      graph,
      spec: m.spec,
      selected: 0,
      expert,
      overview: true,
      range: layer.mlp.kind === "moe" ? { start: 0, end: 8 } : null,
      pick: () => {},
    },
    false,
  );
  const banks = scene.labels.filter((c) => c.key === "bank");
  const ids = banks.map((c) => graph.ops[c.pick!.id]!.id);
  return { scene, graph, banks, ids };
}

it("expands the actual attention operators rather than a fixed four-block picture", () => {
  const gdn = inspect(qwen, 0);
  expect(gdn.ids.map((x) => x.split(".").at(-1))).toEqual(["qkv", "gate", "conv", "state", "o_proj"]);
  const dsa = inspect(deepseek, 14);
  expect(dsa.ids.some((id) => id.endsWith(".self_attn.index"))).toBe(true);
  expect(dsa.ids.some((id) => id.endsWith(".self_attn.q_a"))).toBe(true);
  const sw = inspect(deepseek, 0);
  expect(sw.ids.some((id) => id.endsWith(".self_attn.index"))).toBe(false);
  expect(sw.banks.some((b) => b.label.includes("滑窗"))).toBe(true);
});

it("each overview annotation opens a matching operator with a real mesh on every layer family", () => {
  const seen = new Set<string>();
  for (const m of catalog) {
    for (const l of m.spec.layers) {
      const graph = buildLayerGraph(m.spec, l.index);
      const sig =
        graph.attention +
        "-" +
        l.mlp.kind +
        "-" +
        graph.ops.map((o) => o.id.split(".").slice(2).join(".")).join("|");
      if (seen.has(sig)) continue;
      seen.add(sig);
      const { scene, banks, ids } = inspect(m, l.index);
      const actual = graph.ops
        .filter((op) => /\.(?:linear_attn|self_attn|attn)\./.test(op.id))
        .map((o) => o.id);
      expect(ids, m.name + " · " + l.index).toEqual(actual);
      for (const bank of banks) {
        expect(bank.pick?.type).toBe("op");
        expect(scene.parts.some((b) => b.pick?.type === "op" && b.pick.id === bank.pick!.id)).toBe(true);
        expect(bank.pick!.id).toBeGreaterThan(0);
      }
    }
  }
  expect(seen.size).toBeGreaterThan(12);
});
it("one expert has its own weight bundle and the label follows the selection", () => {
  const { scene } = inspect(qwen, 0, 7);
  const focus = scene.labels.find((x) => x.key === "owner");
  expect(focus?.label).toContain("E7");
  const routes = scene.parts.filter((x) => x.pick?.type === "expert");
  expect(new Set(routes.map((x) => x.pick!.id)).size).toBe(512);
  expect(routes.filter((x) => x.pick?.id === 6)).toHaveLength(3);
});

it("scales the packed projection by channel width in both views and counts router results", () => {
  for (const [m, index] of [
    [qwen, 0],
    [deepseek, 14],
  ] as const) {
    const { scene, graph } = inspect(m, index);
    const single = layerParts(
      { spec: m.spec, graph, selected: 0, expert: null, overview: false, range: null, pick: () => {} },
      false,
    );
    const router = graph.ops.findIndex((x) => x.kind === "router");
    const mlp = m.spec.layers[index]!.mlp;
    if (mlp.kind !== "moe") throw Error("expected MoE");
    for (const { parts } of [scene, single]) {
      expect(parts.filter((x) => x.pick?.type === "op" && x.pick.id === router)).toHaveLength(mlp.topK);
    }
    if (m === qwen) {
      const proj = graph.ops.findIndex((x) => x.id.endsWith("linear_attn.qkv"));
      const shape = graph.ops[proj]!.shape!;
      expect(shape.segments?.map((s) => s.width)).toEqual([2048, 2048, 8192]);
      const widths = single.parts
        .filter((x) => x.pick?.type === "op" && x.pick.id === proj)
        .map((x) => x.matrix)
        .filter((x) => Math.hypot(...x.elements.slice(4, 7)) > 0.2)
        .map((x) => Math.hypot(...x.elements.slice(0, 3)));
      expect(widths).toHaveLength(3);
      expect(widths[1]! / widths[0]!).toBeCloseTo(1);
      expect(widths[2]! / widths[0]!).toBeCloseTo(4);
    }
  }
});

it("renders continuous matrix prisms with per-op individual plinths and zero Vermilion on 3D tensors", () => {
  for (const dark of [false, true]) {
    const palette = Object.values(inks(dark)).map((h) => h.toLowerCase());
    expect(palette).not.toContain("#e04f26");
    expect(palette).not.toContain("#ff6842");
  }
  const graph = buildLayerGraph(deepseek.spec, 14);
  const single = layerParts(
    { spec: deepseek.spec, graph, selected: 7, expert: null, overview: false, range: null, pick: () => {} },
    false,
  );
  const pickableOps = single.parts.filter((p) => p.pick?.type === "op");
  // Continuous prisms replace 600+ LEGO chiclets while preserving multi-part mathematical splits (>17)
  expect(pickableOps.length).toBeGreaterThan(17);
  expect(pickableOps.length).toBeLessThan(80);
  expect(pickableOps.every((p) => p.surface === "prism")).toBe(true);
  // Every non-pickable plinth/shadow is anchored to an individual flowOp (no full-column opaque tray wall)
  const deckDecor = single.parts.filter((p) => p.pick === null && p.flowDeck !== undefined);
  expect(deckDecor.length).toBeGreaterThanOrEqual(graph.ops.length * 2);
  expect(deckDecor.every((p) => p.flowOp !== undefined)).toBe(true);
});

it("propagates real Top-K across Router, MoE Expert, and Combine and distinguishes Engram, KV Cache, and ShortConv", () => {
  for (const [m, layerIdx, expectedK] of [
    [deepseek, 14, 6],
    [qwen, 1, 10],
  ] as const) {
    const graph = buildLayerGraph(m.spec, layerIdx);
    const single = layerParts(
      { spec: m.spec, graph, selected: 0, expert: null, overview: false, range: null, pick: () => {} },
      false,
    );
    const routerIdx = graph.ops.findIndex((o) => o.kind === "router");
    const expertIdx = graph.ops.findIndex((o) => o.kind === "expert");
    const combineIdx = graph.ops.findIndex((o) => o.kind === "combine");

    const routerPrisms = single.parts.filter((p) => p.pick?.type === "op" && p.pick.id === routerIdx);
    const expertAct = single.parts.find(
      (p) => p.pick?.type === "op" && p.pick.id === expertIdx && p.role === "act",
    );
    const combineCollector = single.parts.find(
      (p) => p.pick?.type === "op" && p.pick.id === combineIdx && p.role === "weight",
    );

    expect([routerPrisms.length, expertAct?.grid?.[0], combineCollector?.grid?.[0]]).toEqual([
      expectedK,
      expectedK,
      expectedK,
    ]);
  }

  // Distinct memory operator geometries: Engram vs KV Cache (DeepSeek L14) vs ShortConv (Qwen L0)
  const dsGraph = buildLayerGraph(deepseek.spec, 14);
  const dsParts = layerParts(
    {
      spec: deepseek.spec,
      graph: dsGraph,
      selected: 0,
      expert: null,
      overview: false,
      range: null,
      pick: () => {},
    },
    false,
  ).parts;
  const engramIdx = dsGraph.ops.findIndex((o) => o.id.endsWith(".engram"));
  const cacheIdx = dsGraph.ops.findIndex((o) => o.id.endsWith(".self_attn.cache"));
  const engramPrisms = dsParts.filter((p) => p.pick?.type === "op" && p.pick.id === engramIdx);
  const cachePrisms = dsParts.filter((p) => p.pick?.type === "op" && p.pick.id === cacheIdx);

  const qwenGraph = buildLayerGraph(qwen.spec, 0);
  const qwenParts = layerParts(
    {
      spec: qwen.spec,
      graph: qwenGraph,
      selected: 0,
      expert: null,
      overview: false,
      range: null,
      pick: () => {},
    },
    false,
  ).parts;
  const convIdx = qwenGraph.ops.findIndex((o) => o.id.endsWith(".linear_attn.conv"));
  const convPrisms = qwenParts.filter((p) => p.pick?.type === "op" && p.pick.id === convIdx);

  expect(engramPrisms).toHaveLength(2);
  expect(cachePrisms).toHaveLength(3);
  expect(convPrisms).toHaveLength(5);
  const tapHeights = convPrisms.slice(1).map((p) => Math.hypot(...p.matrix.elements.slice(4, 7)));
  expect(tapHeights[3]!).toBeGreaterThan(tapHeights[0]!);
});

it("maintains monotonic 5-rung grayscale luma separation in both Porcelain and Basalt", () => {
  const luma = (hex: string) => {
    const n = Number.parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255,
      g = (n >> 8) & 255,
      b = n & 255;
    return 0.299 * r + 0.587 * g + 0.114 * b;
  };
  const night = inks(true);
  expect(Math.abs(luma(night.signal) - luma(night.writeSignal))).toBeGreaterThanOrEqual(20);
  expect(luma(night.idle)).toBeLessThan(luma(night.done));
  expect(luma(night.done)).toBeLessThan(luma(night.writeSignal));
  expect(luma(night.writeSignal)).toBeLessThan(luma(night.signal));
  expect(luma(night.signal)).toBeLessThan(luma(night.selected));

  const day = inks(false);
  expect(luma(day.idle) - luma(day.done)).toBeGreaterThanOrEqual(16);
  expect(luma(day.selected)).toBeLessThan(luma(day.signal));
  expect(luma(day.signal)).toBeLessThan(luma(day.writeSignal));
  expect(luma(day.writeSignal)).toBeLessThan(luma(day.done));
  expect(luma(day.done)).toBeLessThan(luma(day.idle));
});

it("preserves exact or explicitly grouped Top-K and ShortConv counts across parseHfConfig -> buildLayerGraph -> 3D without silent clamping", () => {
  const mutateQwenRaw = (topK: number, convKernel: number) => {
    const raw = structuredClone(qwen.raw) as Record<string, unknown>;
    const target =
      raw.text_config && typeof raw.text_config === "object"
        ? (raw.text_config as Record<string, unknown>)
        : raw;
    target.num_experts_per_tok = topK;
    target.linear_conv_kernel_dim = convKernel;
    return parseHfConfig(raw);
  };

  for (const topK of [1, 6, 10, 16, 48, 64] as const) {
    const spec = mutateQwenRaw(topK, 4);
    const graph = buildLayerGraph(spec, 0);
    const single = layerParts(
      { spec, graph, selected: 0, expert: null, overview: false, range: null, pick: () => {} },
      false,
    );
    const overview = modelParts(
      { spec, graph, selected: 0, expert: null, overview: true, range: { start: 0, end: 8 }, pick: () => {} },
      false,
    );

    const routerIdx = graph.ops.findIndex((o) => o.kind === "router");
    const expertIdx = graph.ops.findIndex((o) => o.kind === "expert");
    const combineIdx = graph.ops.findIndex((o) => o.kind === "combine");

    const singleRouter = single.parts.filter((p) => p.pick?.type === "op" && p.pick.id === routerIdx);
    const overviewRouter = overview.parts.filter((p) => p.pick?.type === "op" && p.pick.id === routerIdx);
    const expertAct = single.parts.find(
      (p) => p.pick?.type === "op" && p.pick.id === expertIdx && p.role === "act",
    )!;
    const combineCollector = single.parts.find(
      (p) => p.pick?.type === "op" && p.pick.id === combineIdx && p.role === "weight",
    )!;

    expect(single.topKGrouping.semanticCount).toBe(topK);
    if (topK <= 16) {
      expect(single.topKGrouping.aggregated).toBe(false);
      expect(singleRouter).toHaveLength(topK);
      expect(overviewRouter).toHaveLength(topK);
      expect(expertAct.grid?.[0]).toBe(topK);
      expect(combineCollector.grid?.[0]).toBe(topK);
    } else {
      const expectedSpan = topK / 16;
      const expectedLabel = `16 组 × ${expectedSpan}`;
      expect(single.topKGrouping.aggregated).toBe(true);
      expect(single.topKGrouping.visualGroups).toBe(16);
      expect(single.topKGrouping.groupSpan).toBe(expectedSpan);
      expect(single.topKGrouping.groupLabel).toBe(expectedLabel);
      expect(singleRouter).toHaveLength(16);
      expect(overviewRouter).toHaveLength(16);
      expect(singleRouter.reduce((sum, p) => sum + (p.grid?.[0] ?? 0), 0)).toBe(topK);
      expect(overviewRouter.reduce((sum, p) => sum + (p.grid?.[0] ?? 0), 0)).toBe(topK);
      expect((expertAct.grid?.[0] ?? 0) * (expertAct.grid?.[2] ?? 0)).toBe(topK);
      expect((combineCollector.grid?.[0] ?? 0) * (combineCollector.grid?.[2] ?? 0)).toBe(topK);

      const routerLabel = single.labels.find((l) => l.pick?.type === "op" && l.pick.id === routerIdx);
      const expertLabel = single.labels.find((l) => l.pick?.type === "op" && l.pick.id === expertIdx);
      const feedLabel = overview.labels.find((l) => l.key === "feed");
      expect(routerLabel?.sub).toContain(`${topK} 路 · ${expectedLabel}`);
      expect(expertLabel?.sub).toContain(`${topK} 路 · ${expectedLabel}`);
      expect(feedLabel?.sub).toContain(`Top ${topK} · ${expectedLabel}`);
    }
  }

  for (const convTaps of [1, 4, 8, 12, 16] as const) {
    const spec = mutateQwenRaw(10, convTaps);
    const graph = buildLayerGraph(spec, 0);
    const single = layerParts(
      { spec, graph, selected: 0, expert: null, overview: false, range: null, pick: () => {} },
      false,
    );
    const convIdx = graph.ops.findIndex((o) => o.id.endsWith(".linear_attn.conv"));
    const convPrisms = single.parts.filter((p) => p.pick?.type === "op" && p.pick.id === convIdx);
    const tapPrisms = convPrisms.slice(1);
    expect(single.convGrouping.semanticCount).toBe(convTaps);
    if (convTaps <= 12) {
      expect(single.convGrouping.aggregated).toBe(false);
      expect(tapPrisms).toHaveLength(convTaps);
    } else {
      expect(single.convGrouping.aggregated).toBe(true);
      expect(tapPrisms.reduce((sum, p) => sum + (p.grid?.[0] ?? 0), 0)).toBe(convTaps);
      const convLabel = single.labels.find((l) => l.pick?.type === "op" && l.pick.id === convIdx);
      expect(convLabel?.sub).toContain(`${convTaps} 阶 · ${single.convGrouping.groupLabel}`);
    }
  }
});

it("sweeps all Top-K 1..512 and Conv 1..64 with exact cell sums and pairwise-distinct render digests in both 3D views", () => {
  const mutateQwenRaw = (topK: number, convKernel: number) => {
    const raw = structuredClone(qwen.raw) as Record<string, unknown>;
    const target =
      raw.text_config && typeof raw.text_config === "object"
        ? (raw.text_config as Record<string, unknown>)
        : raw;
    target.num_experts_per_tok = topK;
    target.linear_conv_kernel_dim = convKernel;
    return parseHfConfig(raw);
  };

  // Metadata-stripped render digest (hashes only GPU-visible matrix, grid, major, role, surface)
  const renderDigest = (parts: ReturnType<typeof layerParts>["parts"]) =>
    parts
      .map(
        (p) =>
          `${p.surface}:${p.role ?? ""}:${(p.grid ?? []).join("x")}:${(p.major ?? []).join(",")}:${p.matrix.elements.map((v) => v.toFixed(4)).join(",")}`,
      )
      .join("|");

  const expertDigests = new Set<string>();
  const combineDigests = new Set<string>();
  const routerDigests = new Set<string>();
  const overviewRouterDigests = new Set<string>();

  const baseSpec = mutateQwenRaw(10, 4);
  for (let topK = 1; topK <= 512; topK++) {
    // Run full parseHfConfig on prime/non-divisible/boundary suite and direct spec clone across all 512 values
    const spec =
      topK <= 24 || [31, 32, 47, 48, 63, 64, 65, 127, 128, 255, 256, 511, 512].includes(topK)
        ? mutateQwenRaw(topK, 4)
        : {
            ...baseSpec,
            layers: baseSpec.layers.map((l, idx) =>
              idx === 0 && l.mlp.kind === "moe" ? { ...l, mlp: { ...l.mlp, topK } } : l,
            ),
          };
    const graph = buildLayerGraph(spec, 0);
    const single = layerParts(
      { spec, graph, selected: 0, expert: null, overview: false, range: null, pick: () => {} },
      false,
    );
    const overview = modelParts(
      { spec, graph, selected: 0, expert: null, overview: true, range: { start: 0, end: 8 }, pick: () => {} },
      false,
    );

    const routerIdx = graph.ops.findIndex((o) => o.kind === "router");
    const expertIdx = graph.ops.findIndex((o) => o.kind === "expert");
    const combineIdx = graph.ops.findIndex((o) => o.kind === "combine");

    const singleRouter = single.parts.filter((p) => p.pick?.type === "op" && p.pick.id === routerIdx);
    const overviewRouter = overview.parts.filter((p) => p.pick?.type === "op" && p.pick.id === routerIdx);
    const expertActParts = single.parts.filter(
      (p) => p.pick?.type === "op" && p.pick.id === expertIdx && p.role === "act",
    );
    const combineCollectors = single.parts.filter(
      (p) => p.pick?.type === "op" && p.pick.id === combineIdx && p.role === "weight",
    );

    expect(singleRouter.reduce((s, p) => s + (p.grid?.[0] ?? 0) * (p.grid?.[2] ?? 1), 0)).toBe(topK);
    expect(overviewRouter.reduce((s, p) => s + (p.grid?.[0] ?? 0) * (p.grid?.[2] ?? 1), 0)).toBe(topK);
    expect(expertActParts.reduce((s, p) => s + (p.grid?.[0] ?? 0) * (p.grid?.[2] ?? 0), 0)).toBe(topK);
    expect(combineCollectors.reduce((s, p) => s + (p.grid?.[0] ?? 0) * (p.grid?.[2] ?? 0), 0)).toBe(topK);

    if (topK === 17) {
      expect(single.topKGrouping.groupLabel).toBe("8 组 × 2 + 1");
      expect(expertActParts).toHaveLength(2);
      expect(combineCollectors).toHaveLength(2);
    }

    routerDigests.add(renderDigest(singleRouter));
    overviewRouterDigests.add(renderDigest(overviewRouter));
    expertDigests.add(renderDigest(expertActParts));
    combineDigests.add(renderDigest(combineCollectors));
  }

  expect(routerDigests.size).toBe(512);
  expect(overviewRouterDigests.size).toBe(512);
  expect(expertDigests.size).toBe(512);
  expect(combineDigests.size).toBe(512);

  const singleConvDigests = new Set<string>();
  const overviewConvDigests = new Set<string>();

  for (let conv = 1; conv <= 64; conv++) {
    const spec = mutateQwenRaw(10, conv);
    const graph = buildLayerGraph(spec, 0);
    const single = layerParts(
      { spec, graph, selected: 0, expert: null, overview: false, range: null, pick: () => {} },
      false,
    );
    const overview = modelParts(
      { spec, graph, selected: 0, expert: null, overview: true, range: { start: 0, end: 8 }, pick: () => {} },
      false,
    );
    const convIdx = graph.ops.findIndex((o) => o.id.endsWith(".linear_attn.conv"));
    const singleTapParts = single.parts
      .filter((p) => p.pick?.type === "op" && p.pick.id === convIdx)
      .slice(1);
    const overviewConvParts = overview.parts.filter((p) => p.pick?.type === "op" && p.pick.id === convIdx);

    expect(singleTapParts.reduce((s, p) => s + (p.grid?.[0] ?? 0) * (p.grid?.[2] ?? 1), 0)).toBe(conv);
    expect(overviewConvParts.reduce((s, p) => s + (p.grid?.[0] ?? 0) * (p.grid?.[2] ?? 0), 0)).toBe(conv);

    const bankLabel = overview.labels.find(
      (l) => l.key === "bank" && l.pick?.type === "op" && l.pick.id === convIdx,
    )!;
    if (conv <= 16) {
      expect(bankLabel.label).toBe("卷积");
      expect(bankLabel.sub).toBe("");
    } else {
      expect(bankLabel.label).toBe(`卷积·${conv}`);
      expect(bankLabel.sub.length).toBeGreaterThan(0);
    }
    if (conv === 17) {
      expect(bankLabel.sub).toBe("8×2+1");
      expect(overviewConvParts).toHaveLength(2);
    }

    singleConvDigests.add(renderDigest(singleTapParts));
    overviewConvDigests.add(renderDigest(overviewConvParts));
  }

  expect(singleConvDigests.size).toBe(64);
  expect(overviewConvDigests.size).toBe(64);
});
