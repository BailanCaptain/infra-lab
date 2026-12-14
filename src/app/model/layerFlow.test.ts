import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as T from "three";
import { describe, expect, it } from "vitest";
import { catalog, getCatalogModel } from "../../sim/modelspec/catalog";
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
import { layerParts } from "./tensorGeometry";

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

  it("clips 3D route ports against true projected tensor silhouettes within 0–1px under orbit rotation", () => {
    const ds = getCatalogModel("deepseek-v4-1-flash")!;
    const graph = buildLayerGraph(ds.spec, 14);
    const assembled = layerParts(
      { spec: ds.spec, graph, selected: 7, expert: null, overview: false, range: null, pick: () => {} },
      false,
    );
    const unit = 50,
      w = 838,
      h = 570;
    const corners: ReadonlyArray<readonly [number, number, number]> = [
      [-0.5, -0.5, -0.5],
      [-0.5, -0.5, 0.5],
      [-0.5, 0.5, -0.5],
      [-0.5, 0.5, 0.5],
      [0.5, -0.5, -0.5],
      [0.5, -0.5, 0.5],
      [0.5, 0.5, -0.5],
      [0.5, 0.5, 0.5],
    ];

    for (const [az, el] of [
      [0, 0],
      [0.12, 0.08],
      [-0.12, -0.07],
    ] as const) {
      const cam = new T.OrthographicCamera(
        -w / (2 * unit),
        w / (2 * unit),
        h / (2 * unit),
        -h / (2 * unit),
        0.1,
        120,
      );
      cam.position.set(42 * Math.sin(az), 42 * Math.sin(el), 42 * Math.cos(az) * Math.cos(el));
      cam.lookAt(0, 0, 0);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      const proj = (v: T.Vector3): Point2D => {
        const p = v.clone().project(cam);
        return [((1 + p.x) * w) / 2, ((1 - p.y) * h) / 2];
      };
      const hullOf = (opIdx: number) => {
        const pts: Point2D[] = [];
        for (const b of assembled.parts) {
          if (
            !((b.pick?.type === "op" && b.pick.id === opIdx) || (b.surface === "prism" && b.flowOp === opIdx))
          )
            continue;
          for (const [cx, cy, cz] of corners) {
            pts.push(proj(new T.Vector3(cx, cy, cz).applyMatrix4(b.matrix)));
          }
        }
        return convexHull2D(pts);
      };
      const h7 = hullOf(7),
        h8 = hullOf(8);
      const c7 = proj(new T.Vector3(assembled.flow.centers[7]![0], -assembled.flow.centers[7]![1], 0));
      const c8 = proj(new T.Vector3(assembled.flow.centers[8]![0], -assembled.flow.centers[8]![1], 0));
      const trimmed = trimPolylineToSilhouettes([c7, c8], h7, h8, 0.5, 0.45);
      const tip = trimmed.at(-1)!;
      // Tip must sit strictly outside h8 at exact 0–1px clearance from the sloped top silhouette edge at tip.x
      expect(pointInConvexHull(tip, h8)).toBe(false);
      const hit = clipSegmentConvexHull(c8, c7, h8)!;
      const boundaryPt: Point2D = [c8[0] + (c7[0] - c8[0]) * hit[1], c8[1] + (c7[1] - c8[1]) * hit[1]];
      const gap = Math.hypot(boundaryPt[0] - tip[0], boundaryPt[1] - tip[1]);
      expect(gap).toBeGreaterThanOrEqual(0.35);
      expect(gap).toBeLessThanOrEqual(0.95);
    }
  });

  it("keeps all 3,100+ receiver endpoints across all deduplicated catalog topologies x 5 orbit angles at 0–1px from real sub-prisms", () => {
    const corners: ReadonlyArray<readonly [number, number, number]> = [
      [-0.5, -0.5, -0.5],
      [-0.5, -0.5, 0.5],
      [-0.5, 0.5, -0.5],
      [-0.5, 0.5, 0.5],
      [0.5, -0.5, -0.5],
      [0.5, -0.5, 0.5],
      [0.5, 0.5, -0.5],
      [0.5, 0.5, 0.5],
    ];
    const w = 838,
      h = 570;
    const angles: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [0.135, 0.088],
      [-0.135, -0.088],
      [0.135, -0.088],
      [-0.135, 0.088],
    ];
    const seen = new Set<string>();
    let checkedEndpoints = 0;

    for (const model of catalog) {
      for (const layer of model.spec.layers) {
        const graph = buildLayerGraph(model.spec, layer.index);
        const topoSig = graph.ops
          .map(
            (op) =>
              `${op.kind}:${op.id.split(".").slice(2).join(".")}:${op.inputs.length}:${op.shape?.dims.join("x") ?? ""}`,
          )
          .join("|");
        if (seen.has(topoSig)) continue;
        seen.add(topoSig);

        const assembled = layerParts(
          {
            spec: model.spec,
            graph,
            selected: 0,
            expert: null,
            overview: false,
            range: null,
            pick: () => {},
          },
          false,
        );
        const flow = assembled.flow;
        const rows = Math.max(flow.split, flow.centers.length - flow.split);
        const gutter = 94;
        const rowPitchPx = rows > 1 ? (h - gutter) / (rows - 1) : h - gutter;
        const unit = T.MathUtils.clamp(Math.min(114 / 2.08, Math.max(11, (rowPitchPx - 16) / 0.54)), 9, 54);
        const vertical = (h - gutter) / (2 * flow.half * unit);
        const corridorTarget = T.MathUtils.clamp(w * 0.185, 142, 166);
        const tensorPx = 2.08 * unit;
        const horizontal = T.MathUtils.clamp(
          (corridorTarget * 0.5 + tensorPx * 0.5) / (3.7 * unit),
          0.52,
          1.45,
        );
        const dy = -6;

        const plane = ([x, z]: readonly [number, number]) => {
          const colWorld = 3.7 * horizontal;
          const corrHalf = Math.max(0.45, colWorld - 1.12);
          const wx = Math.abs(x) >= 3.69 ? Math.sign(x) * colWorld : x * (corrHalf / 2.58);
          return new T.Vector3(wx, -z * vertical, 0);
        };

        const opParts: (typeof assembled.parts)[] = flow.centers.map(() => []);
        for (const b of assembled.parts) {
          if (b.pick?.type === "op") opParts[b.pick.id]?.push(b);
        }

        for (const [az, el] of angles) {
          const cam = new T.OrthographicCamera(
            -w / (2 * unit),
            w / (2 * unit),
            (h / 2 + dy) / unit,
            (-h / 2 + dy) / unit,
            0.1,
            120,
          );
          cam.position.set(42 * Math.sin(az), 42 * Math.sin(el), 42 * Math.cos(az) * Math.cos(el));
          cam.lookAt(0, 0, 0);
          cam.updateProjectionMatrix();
          cam.updateMatrixWorld();

          const proj = (v: T.Vector3): Point2D => {
            const p = v.clone().project(cam);
            return [((1 + p.x) * w) / 2, ((1 - p.y) * h) / 2];
          };
          const subHulls = flow.centers.map(([ox, oz], idx) => {
            const lift = idx === 0 ? 2 / Math.max(unit, 14) : 0;
            const dx = ox * (horizontal - 1);
            const oy = -oz * (vertical - 1) + lift;
            return (opParts[idx] ?? []).map((b) =>
              convexHull2D(
                corners.map(([cx, cy, cz]) => {
                  const pt = new T.Vector3(cx, cy, cz).applyMatrix4(b.matrix);
                  pt.x += dx;
                  pt.y += oy;
                  return proj(pt);
                }),
              ),
            );
          });

          for (const trace of flow.traces) {
            const raw2D = trace.points.map((p) => proj(plane(p)));
            const trimmed = trimPolylineToSubHulls(
              raw2D,
              subHulls[trace.from]!,
              subHulls[trace.to]!,
              0.5,
              0.45,
            );
            const sampled = sampleRoundedPolyline(trimmed, T.MathUtils.clamp(unit * 0.22, 4.5, 9.5), 8);
            if (sampled.totalLength < 2.2) continue;
            const tipPt = pointAtArcLength(sampled, 1);
            const { distance, insideAny } = minDistanceToSubHulls([tipPt.x, tipPt.y], subHulls[trace.to]!);
            checkedEndpoints++;
            if (insideAny || distance > 1.0) {
              throw new Error(
                `${model.id} L${layer.index} [${trace.from + 1}->${trace.to + 1}] angle(${az},${el}) inside=${insideAny} dist=${distance.toFixed(3)}px`,
              );
            }
          }
        }
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(31);
    expect(checkedEndpoints).toBeGreaterThanOrEqual(3100);
  });

  it("enforces WCAG >= 4.6:1 for 3D ordinals/done titles and >= 3.05:1 for composited 3D dependency wires", () => {
    const structureCss = readFileSync(resolve(__dirname, "structure.css"), "utf8");
    const tensorsCss = readFileSync(resolve(__dirname, "tensors.css"), "utf8");
    expect(tensorsCss).toContain("var(--mx-ord-ink");
    expect(tensorsCss).toContain("var(--mx-done-ink");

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
    const contrast = (fgHex: string, bgHex: string, alpha = 1) => {
      const f = rgb(fgHex),
        b = rgb(bgHex);
      const comp: [number, number, number] = [
        Math.round(alpha * f[0] + (1 - alpha) * b[0]),
        Math.round(alpha * f[1] + (1 - alpha) * b[1]),
        Math.round(alpha * f[2] + (1 - alpha) * b[2]),
      ];
      const l1 = relLum(comp),
        l2 = relLum(b);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const wireIdleOpacity = Number(
      tensorsCss.match(/\.st\s+\.mx-wire\s*\{[^}]*opacity:\s*([0-9.]+)/)?.[1] ?? "1",
    );
    const wireDoneOpacity = Number(
      tensorsCss.match(/\.st\s+\.mx-wire\[data-state="done"\]\s*\{[^}]*opacity:\s*([0-9.]+)/)?.[1] ?? "1",
    );

    for (const vars of [day, night]) {
      const sheet = vars["--mx-sheet"]!;
      // Text & caption ordinals >= 4.6:1
      expect(contrast(vars["--mx-ord-ink"]!, sheet)).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-ord-ink"]!, vars["--mx-card-bg"]!)).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-done-ink"]!, sheet)).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-state-in"]!, vars["--mx-in-bg"]!)).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-state-out"]!, vars["--mx-out-bg"]!)).toBeGreaterThanOrEqual(4.6);
      expect(contrast(vars["--mx-state-active"]!, vars["--mx-active-bg"]!)).toBeGreaterThanOrEqual(4.6);
      // Composited 3D dependency wires >= 3.05:1
      expect(contrast(vars["--mx-wire-idle"]!, sheet, wireIdleOpacity)).toBeGreaterThanOrEqual(3.05);
      expect(contrast(vars["--mx-wire-done"]!, sheet, wireDoneOpacity)).toBeGreaterThanOrEqual(3.05);
      expect(contrast(vars["--mx-wire-skip"]!, sheet, 1)).toBeGreaterThanOrEqual(3.05);
      expect(contrast(vars["--mx-state-in"]!, sheet, 1)).toBeGreaterThanOrEqual(3.05);
      expect(contrast(vars["--mx-state-out"]!, sheet, 1)).toBeGreaterThanOrEqual(3.05);
    }
  });
});
