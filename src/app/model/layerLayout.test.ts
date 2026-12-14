import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { catalog, getCatalogModel } from "../../sim/modelspec/catalog";
import { buildLayerGraph } from "../../sim/modelspec/graph";
import { isWriteFraction, layerFlow, stageAt, WRITE_PHASE_START, wireEdgeState } from "./layerFlow";
import {
  findOrthogonalCrossings,
  type HeaderBox,
  layerLayout,
  type Point,
  roundedRoute,
} from "./layerLayout";
import { inks, layerParts, modelParts, type SceneData } from "./tensorGeometry";

const here = dirname(fileURLToPath(import.meta.url));

function segmentHitsHeader(a: Point, b: Point, box: HeaderBox, strokePad = 1.5): boolean {
  const minX = Math.min(a[0], b[0]) - strokePad;
  const maxX = Math.max(a[0], b[0]) + strokePad;
  const minY = Math.min(a[1], b[1]) - strokePad;
  const maxY = Math.max(a[1], b[1]) + strokePad;
  return maxX > box.x0 && minX < box.x1 && maxY > box.y0 && minY < box.y1;
}

describe("Phase 3 Slice D — 2D dynamic skip-gutter layout (layerLayout)", () => {
  const ds = getCatalogModel("deepseek-v4-1-flash")!;
  const graph = buildLayerGraph(ds.spec, 14);

  it.each([320, 359, 699, 700, 824, 1280])(
    "keeps 17-op mHC layer inside >=8px safety margins with disjoint skip lanes at width=%ipx",
    (width) => {
      const { nodes, links, stacked } = layerLayout(graph, width);
      expect(stacked).toBe(width < 700);
      expect(nodes).toHaveLength(17);

      for (const node of nodes) {
        expect(node.height).toBeGreaterThanOrEqual(52);
        expect(node.x - node.width / 2).toBeGreaterThanOrEqual(8 - 1e-6);
        expect(node.x + node.width / 2).toBeLessThanOrEqual(width - 8 + 1e-6);
      }

      // Sibling horizontal gap >= 12px and vertical row net gap >= 24px inside each panel
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i]!;
          const b = nodes[j]!;
          if (a.panel !== b.panel) continue;
          if (Math.abs(a.y - b.y) < 1) {
            const hGap = Math.abs(a.x - b.x) - (a.width + b.width) / 2;
            expect(hGap).toBeGreaterThanOrEqual(12 - 1e-6);
          } else {
            const vGap = Math.abs(a.y - b.y) - (a.height + b.height) / 2;
            expect(vGap).toBeGreaterThanOrEqual(24 - 1e-6);
          }
        }
      }

      // Every routed waypoint respects >=8px outer safety margin
      for (const link of links) {
        for (const [px, py] of link.points) {
          expect(px).toBeGreaterThanOrEqual(8 - 1e-6);
          expect(px).toBeLessThanOrEqual(width - 8 + 1e-6);
          expect(Number.isFinite(py)).toBe(true);
        }
      }

      // Overlapping vertical skip segments in the same panel & side never share the same X lane
      const pitch = width < 760 ? 8 : 10;
      const skips = links
        .filter((l) => l.isSkip && l.src.panel === l.dst.panel && l.points.length === 4)
        .map((l) => {
          const laneX = l.points[1]![0];
          const y0 = Math.min(l.points[1]![1], l.points[2]![1]);
          const y1 = Math.max(l.points[1]![1], l.points[2]![1]);
          const panelCenter = nodes.find((n) => n.panel === l.src.panel)!.x;
          return { panel: l.src.panel, side: Math.sign(laneX - panelCenter), laneX, y0, y1 };
        });
      for (let i = 0; i < skips.length; i++) {
        for (let j = i + 1; j < skips.length; j++) {
          const a = skips[i]!;
          const b = skips[j]!;
          if (a.panel === b.panel && a.side === b.side && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 1) {
            expect(Math.abs(a.laneX - b.laneX)).toBeGreaterThanOrEqual(pitch - 1e-6);
          }
        }
      }
    },
  );

  it("never routes any connector segment across panel header exclusion zones across all catalog topologies & widths", () => {
    // Explicit Codex [P2-01] repro: Qwen3.5-397B-A17B L1 at 320px
    const qwen = getCatalogModel("qwen3.5-397b-a17b")!;
    const qwenL1 = buildLayerGraph(qwen.spec, 1);
    const qwen320 = layerLayout(qwenL1, 320);
    const handoff = qwen320.links.find(
      (l) => l.src.panel === 0 && l.dst.op.id.endsWith(".post_attention_layernorm"),
    );
    expect(handoff).toBeDefined();
    expect(handoff!.isSkip).toBe(true);
    for (let k = 1; k < handoff!.points.length; k++) {
      for (const box of qwen320.headerBoxes) {
        expect(segmentHitsHeader(handoff!.points[k - 1]!, handoff!.points[k]!, box)).toBe(false);
      }
    }

    // Full sweep across all distinct catalog layer topologies × [320, 359, 390, 699, 700, 1024, 1440]
    const seen = new Set<string>();
    const sampleGraphs: Array<{ label: string; g: ReturnType<typeof buildLayerGraph> }> = [];
    for (const m of catalog) {
      for (const l of m.spec.layers) {
        const g = buildLayerGraph(m.spec, l.index);
        const sig = `${g.attention}|${l.mlp.kind}|${g.ops.map((o) => `${o.kind}:${o.inputs.length}`).join(",")}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        sampleGraphs.push({ label: `${m.id} L${l.index}`, g });
      }
    }
    expect(sampleGraphs.length).toBeGreaterThanOrEqual(20);

    for (const { label, g } of sampleGraphs) {
      for (const width of [240, 260, 271, 290, 310, 320, 359, 390, 699, 700, 1024, 1440]) {
        const { links, headerBoxes } = layerLayout(g, width);
        for (const link of links) {
          for (let k = 1; k < link.points.length; k++) {
            const p0 = link.points[k - 1]!;
            const p1 = link.points[k]!;
            for (const box of headerBoxes) {
              if (segmentHitsHeader(p0, p1, box)) {
                throw new Error(
                  `${label} @ ${width}px: [${link.src.op.name} -> ${link.dst.op.name}] segment (${p0})->(${p1}) hits panel ${box.panel} header [${box.x0},${box.y0}..${box.x1},${box.y1}]`,
                );
              }
            }
          }
        }
      }
    }
  });

  it("gives mobile 310/320px cross-panel buses >=20px outer margin, zero crossings on DeepSeek/Qwen, >=8px straight entry stubs, and dynamic narrow row heights", () => {
    const qwen = getCatalogModel("qwen3.5-397b-a17b")!;
    const qwenL1 = buildLayerGraph(qwen.spec, 1);
    for (const width of [310, 320]) {
      const { nodes, links, crossings } = layerLayout(qwenL1, width);
      expect(crossings).toEqual([]);
      expect(findOrthogonalCrossings(links)).toEqual([]);
      const shortDep = links.find(
        (l) => l.src.panel === 0 && l.dst.op.id.endsWith(".post_attention_layernorm"),
      )!;
      const longRes = links.find((l) => l.src.panel === 0 && l.dst.panel === 1 && l !== shortDep)!;
      expect(shortDep).toBeDefined();
      expect(longRes).toBeDefined();
      const shortLaneX = shortDep.points[1]![0];
      const longLaneX = longRes.points[1]![0];
      // Short dependency inner (width - 30), long residual outer (width - 20)
      expect(shortLaneX).toBe(width - 30);
      expect(longLaneX).toBe(width - 20);
      // Long residual exits higher than short dependency to prevent near-port crossing
      expect(longRes.points[0]![1]).toBeLessThan(shortDep.points[0]![1]);
      // Shared expert narrow card expands dynamically if needed so text never clips
      const sharedNode = nodes.find((n) => n.op.name.includes("共享专家"))!;
      expect(sharedNode).toBeDefined();
      if (sharedNode.width < 118) {
        expect(sharedNode.height).toBeGreaterThanOrEqual(68);
      }
      // Every routed path preserves >=8px straight final entry into its destination port
      for (const link of links) {
        const d = roundedRoute(link.points, link.isSkip ? 10 : 8, 8);
        const matches = [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)];
        const prev = matches.at(-2)!;
        const end = matches.at(-1)!;
        const finalStraight = Math.hypot(Number(end[1]) - Number(prev[1]), Number(end[2]) - Number(prev[2]));
        expect(finalStraight).toBeGreaterThanOrEqual(8 - 1e-3);
      }
    }

    // Desktop 824px DeepSeek L14: 0 crossings, 11 -> 17 is pure horizontal, 11 -> 12 enters cleanly above 12 -> 14
    const desktop = layerLayout(graph, 824);
    expect(desktop.crossings).toEqual([]);
    const narrowDs = layerLayout(graph, 700);
    const queryNarrow = narrowDs.nodes.find((n) => n.op.name === "Query")!;
    expect(queryNarrow).toBeDefined();
    if (queryNarrow.width < 136) {
      expect(queryNarrow.height).toBeGreaterThanOrEqual(68);
    }
    const bottomBridge = desktop.links.find((l) => l.src.index === 10 && l.dst.index === 16)!;
    expect(bottomBridge).toBeDefined();
    expect(bottomBridge.points).toHaveLength(2);
    expect(bottomBridge.points[0]![1]).toBeCloseTo(bottomBridge.points[1]![1], 3);

    const normIn = desktop.links.find((l) => l.src.index === 10 && l.dst.index === 11)!;
    const normSkip = desktop.links.find((l) => l.src.index === 11 && l.dst.index === 13)!;
    expect(normIn).toBeDefined();
    expect(normSkip).toBeDefined();
    expect(normIn.points.at(-1)![1]).toBeLessThan(normSkip.points[0]![1]);
  });

  it("enforces WCAG AA contrast (>=4.6:1 text/ordinals, >=3.05:1 composited wires) in Porcelain & Basalt", () => {
    const css = readFileSync(resolve(here, "structure.css"), "utf8");
    const parseVars = (block: string) =>
      Object.fromEntries(
        [...block.matchAll(/(--mx-[a-z-]+)\s*:\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!]),
      );
    const dayBlock = css.match(/\.mx-workspace\s*\{([^}]+)\}/)?.[1] ?? "";
    const nightBlock = css.match(/\[data-theme="basalt"\]\s*\.mx-workspace\s*\{([^}]+)\}/)?.[1] ?? "";
    const themes = [
      { name: "porcelain", vars: parseVars(dayBlock), idleAlpha: 0.86 },
      { name: "basalt", vars: parseVars(nightBlock), idleAlpha: 0.86 },
    ] as const;

    const toRgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    const lin = (c: number) => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const lum = (hex: string) => {
      const [r, g, b] = toRgb(hex).map(lin);
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: string, b: string) => {
      const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (l1! + 0.05) / (l2! + 0.05);
    };
    const composite = (fg: string, bg: string, alpha: number) => {
      const f = toRgb(fg),
        b = toRgb(bg);
      return (
        "#" +
        [0, 1, 2]
          .map((i) =>
            Math.round(f[i]! * alpha + b[i]! * (1 - alpha))
              .toString(16)
              .padStart(2, "0"),
          )
          .join("")
      );
    };

    for (const { name, vars, idleAlpha } of themes) {
      const sheet = vars["--mx-sheet"]!;
      const card = vars["--mx-card-bg"]!;
      expect(contrast(vars["--mx-ord-ink"]!, card), `${name} ord/card`).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-ord-ink"]!, sheet), `${name} ord/sheet`).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-done-ink"]!, sheet), `${name} done/sheet`).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-state-in"]!, vars["--mx-in-bg"]!), `${name} in/bg`).toBeGreaterThanOrEqual(
        4.6,
      );
      expect(
        contrast(vars["--mx-state-out"]!, vars["--mx-out-bg"]!),
        `${name} out/bg`,
      ).toBeGreaterThanOrEqual(4.6);
      expect(
        contrast(vars["--mx-state-active"]!, vars["--mx-active-bg"]!),
        `${name} active/bg`,
      ).toBeGreaterThanOrEqual(4.6);
      expect(
        contrast(composite(vars["--mx-wire-idle"]!, sheet, idleAlpha), sheet),
        `${name} wire-idle`,
      ).toBeGreaterThanOrEqual(3.05);
      expect(
        contrast(composite(vars["--mx-wire-skip"]!, sheet, idleAlpha), sheet),
        `${name} wire-skip`,
      ).toBeGreaterThanOrEqual(3.05);
      expect(
        contrast(composite(vars["--mx-wire-done"]!, sheet, 0.88), sheet),
        `${name} wire-done`,
      ).toBeGreaterThanOrEqual(3.05);
    }
  });
});

describe("Phase 3 Slice D — write-phase outgoing state & 3D maquette geometry", () => {
  it("synchronizes WRITE_PHASE_START=0.8 across stageAt, isWriteFraction, and wireEdgeState", () => {
    expect(WRITE_PHASE_START).toBe(0.8);
    expect(isWriteFraction(undefined)).toBe(false);
    expect(isWriteFraction(0.799)).toBe(false);
    expect(isWriteFraction(4.8 - 4)).toBe(true);

    // Static view highlights both incoming ("in") and outgoing ("out")
    expect(wireEdgeState(1, 4, 4, undefined)).toBe("in");
    expect(wireEdgeState(4, 9, 4, undefined)).toBe("out");
    expect(wireEdgeState(0, 1, 4, undefined)).toBe("next");

    // Walkthrough read/process suppresses premature outgoing highlight; write (>=0.8) illuminates it
    expect(wireEdgeState(4, 9, 4, 0.49)).toBe("next");
    expect(wireEdgeState(4, 9, 4, 0.79)).toBe("next");
    expect(wireEdgeState(4, 9, 4, stageAt(4.8, 17).fraction)).toBe("out");
    expect(wireEdgeState(0, 2, 4, 0.5)).toBe("done");

    const ds = getCatalogModel("deepseek-v4-1-flash")!;
    const flow = layerFlow(buildLayerGraph(ds.spec, 14));
    const endStage = stageAt(17, 17);
    expect(endStage.ended).toBe(true);
    const remaining = flow.traces.filter(
      (r) => wireEdgeState(r.from, r.to, endStage.index, endStage.fraction) === "next",
    );
    expect(remaining).toHaveLength(0);
  });

  it("uses pure #RRGGBB tokens, separates non-pickable clay decks, and preserves Qwen bank labels", () => {
    for (const dark of [false, true]) {
      for (const hex of Object.values(inks(dark))) {
        expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }

    const ds = getCatalogModel("deepseek-v4-1-flash")!;
    const dsScene: SceneData = {
      spec: ds.spec,
      graph: buildLayerGraph(ds.spec, 14),
      overview: false,
      selected: 0,
      expert: null,
      range: null,
      pick: () => {},
    };
    const single = layerParts(dsScene, true);
    expect(single.labels.filter((l) => l.key === "op")).toHaveLength(17);
    expect(single.parts.some((p) => p.pick === null && p.flowDeck === -1 && p.surface === "clay")).toBe(true);
    expect(single.parts.some((p) => p.pick === null && p.flowDeck === 1 && p.surface === "shadow")).toBe(
      true,
    );
    expect(single.parts.filter((p) => p.pick?.type === "op").length).toBeGreaterThan(17);

    const qwen = getCatalogModel("qwen3.5-397b-a17b")!;
    const banksAt = (layer: number) =>
      modelParts(
        {
          spec: qwen.spec,
          graph: buildLayerGraph(qwen.spec, layer),
          overview: true,
          selected: 0,
          expert: null,
          range: { start: 0, end: 63 },
          pick: () => {},
        },
        false,
      )
        .labels.filter((l) => l.key === "bank")
        .map((l) => l.label);
    expect(banksAt(0)).toEqual(["QKV", "门控", "卷积", "递推", "输出"]);
    expect(banksAt(3)).toEqual(["Q", "K/V", "缓存", "聚合", "门控", "输出"]);
  });

  it("enforces >= 12px typography floor and zero rogue #179888 hexes in tensors.css & structure.css", () => {
    for (const file of ["tensors.css", "structure.css"]) {
      const css = readFileSync(resolve(here, file), "utf8");
      expect(css).not.toContain("#179888");
      const matches = [...css.matchAll(/font(?:-size)?\s*:[^;]*?\b(\d+(?:\.\d+)?)px\b/g)];
      const sub12 = matches.map((m) => Number(m[1])).filter((px) => px > 0 && px < 12);
      expect(sub12, `${file} has sub-12px font rules: ${sub12.join(", ")}`).toEqual([]);
    }
    const structCss = readFileSync(resolve(here, "structure.css"), "utf8");
    const shapeBlock = structCss.match(/\.st\s+\.mx-op\s+small\s*\{([^}]+)\}/)?.[1] ?? "";
    expect(shapeBlock).toContain("white-space: normal");
    expect(shapeBlock).not.toContain("text-overflow: ellipsis");
  });
});
