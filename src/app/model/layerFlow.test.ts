import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { catalog } from "../../sim/modelspec/catalog";
import { buildLayerGraph } from "../../sim/modelspec/graph";
import {
  clipSegmentConvexHull,
  convexHull2D,
  layerFlow,
  minDistanceToSubHulls,
  motionAt,
  type Point2D,
  pointAtArcLength,
  pointInConvexHull,
  sampleRoundedPolyline,
  stageAt,
  tracePosition,
  trimPolylineToSilhouettes,
  trimPolylineToSubHulls,
} from "./layerFlow";
import { layerLayout } from "./layerLayout";

describe("operator playback", () => {
  it("lands on every dependency without crossing a third operation", () => {
    const seen = new Set<string>();
    for (const { spec } of catalog) {
      for (const { index } of spec.layers) {
        const graph = buildLayerGraph(spec, index);
        const key = graph.ops.map((op) => op.kind + op.inputs.length).join(".");
        if (seen.has(key)) continue;
        seen.add(key);
        const { traces, width, centers } = layerFlow(graph);
        expect(traces).toHaveLength(graph.ops.reduce((n, op) => n + op.inputs.length, 0));
        for (const edge of traces) {
          expect(tracePosition(edge, 0)).toEqual(centers[edge.from]);
          expect(tracePosition(edge, 1)).toEqual(centers[edge.to]);
          expect(graph.ops[edge.to]!.inputs).toContain(graph.ops[edge.from]!.id);
          for (let i = 1; i < edge.points.length; i++) {
            const [x, z] = edge.points[i - 1]!,
              [xx, zz] = edge.points[i]!;
            expect(x === xx || z === zz).toBe(true);
            centers.forEach(([u, v], j) => {
              if (j === edge.from || j === edge.to) return;
              const dx = Math.max(Math.min(x, xx) - u, u - Math.max(x, xx));
              const dz = Math.max(Math.min(z, zz) - v, v - Math.max(z, zz));
              if (dx < width / 2 && dz < 0.665)
                throw Error(`${spec.modelType} ${index} [${edge.from},${edge.to}] crosses ${j}`);
            });
          }
        }
      }
    }
  });

  it("keeps the 2D graph connectors clear of all other operators", () => {
    const seen = new Set<string>();
    for (const { spec } of catalog) {
      for (const { index } of spec.layers) {
        const graph = buildLayerGraph(spec, index);
        const key = graph.ops.map((op) => op.kind + op.inputs.length).join(".");
        if (seen.has(key)) continue;
        seen.add(key);
        for (const width of [286, 304, 359, 430, 597, 699, 700, 760, 824, 1010]) {
          const { links, nodes, height } = layerLayout(graph, width);
          expect(nodes).toHaveLength(graph.ops.length);
          expect(links).toHaveLength(graph.ops.reduce((n, op) => n + op.inputs.length, 0));
          const ports = new Set<string>();
          for (const { src, dst, points } of links) {
            const where = `${spec.modelType} L${index} w${width} [${src.index},${dst.index}]`;
            if (!dst.op.inputs.includes(src.op.id)) throw Error(where + " unknown input");
            for (const [node, [x, y]] of [
              [src, points[0]!],
              [dst, points.at(-1)!],
            ] as const) {
              const dx = Math.abs(node.x - x) - node.width / 2,
                dy = Math.abs(node.y - y) - node.height / 2;
              if (Math.abs(Math.max(dx, dy)) > 0.001) throw Error(where + " disconnected");
              const port = x + "," + y;
              if (ports.has(port)) throw Error(where + " overlapping ports");
              ports.add(port);
            }
            for (const [i, [x, y]] of points.entries()) {
              if (!(x >= 0 && x <= width && y >= 0 && y <= height)) throw Error(where + " outside");
              if (!i) continue;
              const [xx, yy] = points[i - 1]!;
              if (x !== xx && y !== yy) throw Error(where + " diagonal");
              for (const node of nodes) {
                if (node === src || node === dst) continue;
                const dx = Math.max(Math.min(x, xx) - node.x, node.x - Math.max(x, xx));
                const dy = Math.max(Math.min(y, yy) - node.y, node.y - Math.max(y, yy));
                if (dx < node.width / 2 + 0.5 && dy < node.height / 2 + 0.5)
                  throw Error(where + " crosses " + node.index);
              }
            }
          }
        }
      }
    }
  });

  it("holds the entire input still before processing, and finishes the write before the next step", () => {
    expect(motionAt(0)).toEqual({ read: 0, process: 0, write: 0 });
    expect(motionAt(0.45)).toEqual(motionAt(0.5));
    expect(motionAt(0.5)).toEqual({ read: 1, process: 0, write: 0 });
    expect(motionAt(0.8)).toEqual({ read: 1, process: 1, write: 0 });
    expect(motionAt(0.96)).toEqual({ read: 1, process: 1, write: 1 });
    expect(motionAt(1)).toEqual(motionAt(0.96));
  });

  it("seeking back and forth never commits a result before all inputs arrive", () => {
    for (let i = 13; i >= 0; i--) {
      expect(stageAt(i + 0.499, 14)).toMatchObject({ index: i, phase: "read", ended: false });
      expect(stageAt(i + 0.5, 14)).toMatchObject({ index: i, phase: "process", ended: false });
      expect(stageAt(i + 0.799, 14)).toMatchObject({ index: i, phase: "process" });
      expect(stageAt(i + 0.8, 14)).toMatchObject({ index: i, phase: "write", fraction: 0.8 });
      expect(stageAt(i + 0.81, 14)).toMatchObject({ index: i, phase: "write", ended: false });
    }
    expect(stageAt(14, 14)).toMatchObject({ index: 13, phase: "write", ended: true, fraction: 1 });
  });

  it("samples rounded route polylines with monotonic cumulative arc-length and exact endpoints", () => {
    const sampled = sampleRoundedPolyline(
      [
        [40, 20],
        [40, 20],
        [100, 20],
        [160, 20],
        [160, 140],
        [90, 140],
      ],
      10,
      8,
    );
    expect(sampled.d).toContain("Q160.00,20.00");
    expect(sampled.d).toContain("Q160.00,140.00");
    expect(sampled.totalLength).toBeGreaterThan(280);
    expect(sampled.totalLength).toBeLessThan(315);

    const start = pointAtArcLength(sampled, 0);
    const end = pointAtArcLength(sampled, 1);
    const mid = pointAtArcLength(sampled, 0.5);
    expect([start.x, start.y]).toEqual([40, 20]);
    expect([end.x, end.y]).toEqual([90, 140]);
    expect(end.dx).toBeCloseTo(-1, 5);
    expect(end.dy).toBeCloseTo(0, 5);
    expect(Math.hypot(mid.dx, mid.dy)).toBeCloseTo(1, 5);
  });

  it("clips route polylines against convex silhouettes and resolves inter-block slits cleanly", () => {
    const srcHull = convexHull2D([
      [20, 20],
      [60, 20],
      [60, 60],
      [20, 60],
    ]);
    const dstSubA = convexHull2D([
      [140, 16],
      [180, 16],
      [180, 37],
      [140, 37],
    ]);
    const dstSubB = convexHull2D([
      [140, 43],
      [180, 43],
      [180, 64],
      [140, 64],
    ]);
    const cSrc: Point2D = [40, 40];
    const cDst: Point2D = [160, 40];

    const singleTrim = trimPolylineToSilhouettes([cSrc, [160, 26]], srcHull, dstSubA, 0.5, 0.45);
    const tip = singleTrim.at(-1)!;
    expect(pointInConvexHull(tip, dstSubA)).toBe(false);
    const hit = clipSegmentConvexHull([160, 26], cSrc, dstSubA)!;
    const boundaryPt: Point2D = [160 + (cSrc[0] - 160) * hit[1], 26 + (cSrc[1] - 26) * hit[1]];
    expect(Math.hypot(boundaryPt[0] - tip[0], boundaryPt[1] - tip[1])).toBeLessThanOrEqual(0.95);

    const slitTrim = trimPolylineToSubHulls([cSrc, cDst], [srcHull], [dstSubA, dstSubB], 0.5, 0.45);
    const slitTip = slitTrim.at(-1)!;
    const dstCheck = minDistanceToSubHulls(slitTip, [dstSubA, dstSubB]);
    expect(dstCheck.insideAny).toBe(false);
    expect(dstCheck.distance).toBeLessThanOrEqual(1.0);
  });

  it("enforces WCAG >= 4.5:1 contrast across Porcelain & Basalt 4D matrix role tokens and blueprint ordinals", () => {
    const structureCss = readFileSync(resolve(__dirname, "structure.css"), "utf8");
    const tensorsCss = readFileSync(resolve(__dirname, "tensors.css"), "utf8");
    expect(tensorsCss).toContain("var(--mx-ord-ink)");

    const parseVars = (block: string) => {
      const map: Record<string, string> = {};
      for (const m of block.matchAll(/(--mx-[a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b/g)) {
        map[m[1]!] = m[2]!.toLowerCase();
      }
      return map;
    };
    const dayBlock = structureCss.match(/\.mx-workspace\s*\{([^}]+)\}/)![1]!;
    const nightBlock = structureCss.match(/\[data-theme="basalt"\]\s*\.mx-workspace\s*\{([^}]+)\}/)![1]!;
    const day = parseVars(dayBlock);
    const night = parseVars(nightBlock);

    const rgb = (hex: string): [number, number, number] => {
      const n = Number.parseInt(hex.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const relLum = ([r, g, b]: [number, number, number]) => {
      const lin = (c: number) => {
        const s = c / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    };
    const contrast = (fgHex: string, bgHex: string) => {
      const l1 = relLum(rgb(fgHex)),
        l2 = relLum(rgb(bgHex));
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    for (const vars of [day, night]) {
      const sheet = vars["--mx-sheet"]!;
      expect(contrast(vars["--mx-ord-ink"]!, sheet)).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-ord-ink"]!, vars["--mx-card-bg"]!)).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-state-in"]!, vars["--mx-in-bg"]!)).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-state-out"]!, vars["--mx-out-bg"]!)).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-state-active"]!, vars["--mx-active-bg"]!)).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-role-x-ink"]!, vars["--mx-role-x-bg"]!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(vars["--mx-role-w-ink"]!, vars["--mx-role-w-bg"]!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(vars["--mx-role-pr-ink"]!, vars["--mx-role-pr-bg"]!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(vars["--mx-role-kv-ink"]!, vars["--mx-role-kv-bg"]!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(vars["--mx-role-y-ink"]!, vars["--mx-role-y-bg"]!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(vars["--mx-role-comm"]!, vars["--mx-role-comm-bg"]!)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
