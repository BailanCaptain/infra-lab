import { describe, expect, it } from "vitest";
import { ensureWikiGraph, getReaderState } from "../../content/wiki/index";
import { buildToc } from "../../content/wiki/toc";
import {
  buildConstellationLayout,
  CONSTELLATION_CX,
  CONSTELLATION_CY,
  CONSTELLATION_H,
  CONSTELLATION_W,
  classifyConstellationSpotlight,
  computeFilamentPath,
  estimateStarLabelWidth,
  isReferenceArchiveEntry,
  orientSpotlightFilament,
  solveVisibleConstellationLabels,
} from "./causalConstellationLayout";
import { PARAM_HUB_IDS } from "./WikiCausalGraphView";

describe("Force-Directed Knowledge Galaxy Layout Engine (causalConstellationLayout)", () => {
  it("solves the full registry galaxy deterministically in < 50ms with zero NaN and minDist >= 14px", async () => {
    const state = getReaderState();
    const toc = buildToc(state.pages);
    const graph = await ensureWikiGraph();

    // Pass freshly cloned array refs to bypass memo cache and warm V8 JIT before measuring solve latency
    const pagesA = [...state.pages];
    const edgesA = [...graph.edges];
    const layoutA = buildConstellationLayout(pagesA, [...toc], edgesA, new Set(PARAM_HUB_IDS));
    buildConstellationLayout([...state.pages], [...toc], [...graph.edges], new Set(PARAM_HUB_IDS));

    // Measure full uncached force-directed solve across 3 fresh calls (eliminates single-shot GC/OS preemption jitter)
    let layoutB = layoutA;
    let solveMs = Number.POSITIVE_INFINITY;
    for (let sample = 0; sample < 3; sample++) {
      const t0 = performance.now();
      layoutB = buildConstellationLayout(
        [...state.pages],
        [...toc],
        [...graph.edges],
        new Set(PARAM_HUB_IDS),
      );
      solveMs = Math.min(solveMs, performance.now() - t0);
    }

    expect(solveMs).toBeLessThan(process.env.CI ? 150 : 50);
    expect(layoutA.nodes).toHaveLength(state.pages.length);
    expect(layoutA.sectors).toHaveLength(6);
    expect(layoutA.edges.length).toBeGreaterThan(200);

    // 1. 100% deterministic coordinates, radii, edges, and nebula centroids across independent runs
    expect(layoutA.nodes.map((n) => [n.id, n.x, n.y, n.r, n.tier])).toEqual(
      layoutB.nodes.map((n) => [n.id, n.x, n.y, n.r, n.tier]),
    );
    expect(layoutA.sectors.map((s) => [s.spec.id, s.cx, s.cy, s.rx, s.ry])).toEqual(
      layoutB.sectors.map((s) => [s.spec.id, s.cx, s.cy, s.rx, s.ry]),
    );

    // 2. Zero NaN / out-of-bounds nodes & zero ugly ellipsis truncation in star labels
    for (const node of layoutA.nodes) {
      expect(Number.isFinite(node.x)).toBe(true);
      expect(Number.isFinite(node.y)).toBe(true);
      expect(Number.isFinite(node.r)).toBe(true);
      expect(node.x).toBeGreaterThanOrEqual(40);
      expect(node.x).toBeLessThanOrEqual(CONSTELLATION_W - 40);
      expect(node.y).toBeGreaterThanOrEqual(30);
      expect(node.y).toBeLessThanOrEqual(CONSTELLATION_H - 30);
      expect(node.shortLabel.length).toBeGreaterThan(0);
      expect(node.shortLabel).not.toContain("…");
      expect(node.shortLabel).not.toContain("...");
    }

    // 3. Pairwise minimum separation >= 14px (zero overlapping star centers)
    let minPairDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < layoutA.nodes.length; i++) {
      const a = layoutA.nodes[i]!;
      for (let j = i + 1; j < layoutA.nodes.length; j++) {
        const b = layoutA.nodes[j]!;
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (d < minPairDist) minPairDist = d;
      }
    }
    expect(minPairDist).toBeGreaterThanOrEqual(14);

    // 4. 3-Magnitude Star Optics obeys Mag-1 super-hub > Mag-2 bridge > Mag-3 satellite
    const superHubs = layoutA.nodes.filter((n) => n.tier === "super-hub");
    const bridges = layoutA.nodes.filter((n) => n.tier === "bridge");
    const satellites = layoutA.nodes.filter((n) => n.tier === "satellite");
    expect(superHubs.length).toBeGreaterThanOrEqual(30);
    // Every single one of the 6 constellations must shine with >= 3 Mag-1 Alpha Anchor stars
    for (const sec of layoutA.sectors) {
      const sectorAlphas = superHubs.filter((n) => n.sectorId === sec.spec.id);
      expect(sectorAlphas.length, `sector ${sec.spec.id} alpha anchors`).toBeGreaterThanOrEqual(3);
    }
    expect(bridges.length).toBeGreaterThan(10);
    expect(satellites.length).toBeGreaterThan(10);
    for (const n of superHubs) {
      expect(n.r).toBeGreaterThanOrEqual(6.5);
      expect(n.r).toBeLessThanOrEqual(9.1);
    }
    for (const n of bridges) {
      expect(n.r).toBeGreaterThanOrEqual(3.6);
      expect(n.r).toBeLessThanOrEqual(5.5);
    }
    for (const n of satellites) {
      expect(n.r).toBeGreaterThanOrEqual(1.9);
      expect(n.r).toBeLessThanOrEqual(2.6);
    }

    // 5. Galactic ring stratification: Mag-1 Core-26 Alpha stars sit on the luminous inner rim while Mag-3 dust satellites orbit outer halos
    const avgDistToCenter = (xs: typeof layoutA.nodes) =>
      xs.reduce((acc, n) => acc + Math.hypot(n.x - CONSTELLATION_CX, n.y - CONSTELLATION_CY), 0) /
      Math.max(1, xs.length);
    expect(avgDistToCenter(superHubs)).toBeLessThan(avgDistToCenter(satellites));

    // 5b. Sparse constellation skeleton (kills the 1,016-edge cobweb) + Core-26 main-sequence trajectory
    expect(layoutA.skeletonEdgeIndices.length).toBeGreaterThan(40);
    expect(layoutA.skeletonEdgeIndices.length).toBeLessThanOrEqual(115);
    expect(layoutA.coreTrajectoryPath.length).toBeGreaterThan(40);
    expect(layoutA.coreTrajectoryPath).not.toContain("NaN");

    // 6. Nebula cloud centroids & radii are finite and grounded inside canvas
    for (const sec of layoutA.sectors) {
      expect(Number.isFinite(sec.cx)).toBe(true);
      expect(Number.isFinite(sec.cy)).toBe(true);
      expect(sec.rx).toBeGreaterThanOrEqual(100);
      expect(sec.ry).toBeGreaterThanOrEqual(90);
      expect(sec.count).toBeGreaterThan(0);
    }

    // 7. Memoization cache hits on identical input refs
    const layoutMemo = buildConstellationLayout(pagesA, toc, edgesA, PARAM_HUB_IDS);
    const layoutMemo2 = buildConstellationLayout(pagesA, toc, edgesA, PARAM_HUB_IDS);
    expect(layoutMemo2).toBe(layoutMemo);
  });

  it("classifies 1-hop causal spotlight neighborhoods and computes trimmed Bézier filaments cleanly", async () => {
    const state = getReaderState();
    const toc = buildToc(state.pages);
    const graph = await ensureWikiGraph();
    const layout = buildConstellationLayout(state.pages, toc, graph.edges, PARAM_HUB_IDS);

    const spot = classifyConstellationSpotlight("kv-cache", layout.edges);
    expect(spot).not.toBeNull();
    expect(spot!.upstreamIds.size + spot!.downstreamIds.size).toBeGreaterThan(4);

    const path = computeFilamentPath(120, 200, 480, 340, { trimStart: 8, trimEnd: 10 });
    expect(path).toMatch(/^M[\d.-]+,[\d.-]+ Q[\d.-]+,[\d.-]+ [\d.-]+,[\d.-]+$/);
    expect(path).not.toContain("NaN");
  });

  it("includes controlled cross-sector causal bridge edges in skeleton without satellite clutter or conflict edges", async () => {
    const state = getReaderState();
    const toc = buildToc(state.pages);
    const graph = await ensureWikiGraph();
    const layout = buildConstellationLayout(state.pages, toc, graph.edges, PARAM_HUB_IDS);

    const skeletonEdges = layout.skeletonEdgeIndices.map((idx) => layout.edges[idx]!);
    const intraEdges = skeletonEdges.filter((e) => e.sameSector);
    const crossEdges = skeletonEdges.filter((e) => !e.sameSector);

    expect(intraEdges.length).toBeGreaterThanOrEqual(48);
    expect(crossEdges.length).toBeGreaterThan(8);
    expect(crossEdges.length).toBeLessThanOrEqual(24);

    const byPair = new Map<string, number>();
    const byNode = new Map<string, number>();
    for (const edge of skeletonEdges) {
      expect(edge.kind === "builds-on" || edge.kind === "variant-of").toBe(true);
    }
    for (const edge of crossEdges) {
      const a = layout.nodesById.get(edge.from)!;
      const b = layout.nodesById.get(edge.to)!;
      expect(a.sectorId).not.toBe(b.sectorId);
      expect(a.tier).not.toBe("satellite");
      expect(b.tier).not.toBe("satellite");
      const pairKey = a.sectorId < b.sectorId ? `${a.sectorId}|${b.sectorId}` : `${b.sectorId}|${a.sectorId}`;
      byPair.set(pairKey, (byPair.get(pairKey) ?? 0) + 1);
      byNode.set(a.id, (byNode.get(a.id) ?? 0) + 1);
      byNode.set(b.id, (byNode.get(b.id) ?? 0) + 1);
    }
    for (const [, count] of byPair) expect(count).toBeLessThanOrEqual(3);
    for (const [, count] of byNode) expect(count).toBeLessThanOrEqual(2);
  });

  it("orients spotlight filaments strictly upstream -> active -> downstream and keeps conflict/alternative symmetric", () => {
    const active = { id: "kv-cache", r: 8 };
    const upstream = { id: "matmul-and-weights", r: 7 };
    const downstream = { id: "paged-attention", r: 8 };
    const sibling = { id: "linear-attention", r: 5 };

    // 1) Upstream: active builds-on upstream (from=active, to=upstream) -> arrow flows upstream -> active
    const up = orientSpotlightFilament({
      role: "upstream",
      fromNode: active,
      toNode: upstream,
      fromPos: { x: 500, y: 300 },
      toPos: { x: 300, y: 200 },
    });
    expect(up.directional).toBe(true);
    expect(up.startId).toBe("matmul-and-weights");
    expect(up.endId).toBe("kv-cache");
    expect([up.sx, up.sy]).toEqual([300, 200]);
    expect([up.ex, up.ey]).toEqual([500, 300]);

    // 2) Downstream: downstream builds-on active (from=downstream, to=active) -> arrow flows active -> downstream
    const down = orientSpotlightFilament({
      role: "downstream",
      fromNode: downstream,
      toNode: active,
      fromPos: { x: 720, y: 360 },
      toPos: { x: 500, y: 300 },
    });
    expect(down.directional).toBe(true);
    expect(down.startId).toBe("kv-cache");
    expect(down.endId).toBe("paged-attention");
    expect([down.sx, down.sy]).toEqual([500, 300]);
    expect([down.ex, down.ey]).toEqual([720, 360]);

    // 3) Conflict / alternative: symmetric non-directional
    const conflict = orientSpotlightFilament({
      role: "conflict",
      fromNode: active,
      toNode: sibling,
      fromPos: { x: 500, y: 300 },
      toPos: { x: 540, y: 460 },
    });
    expect(conflict.directional).toBe(false);
    expect(conflict.trimStart).toBeCloseTo(active.r + 3.2);
    expect(conflict.trimEnd).toBeCloseTo(sibling.r + 3.2);
  });

  it("identifies all parameter & archive/source reference entries and boosts 1-hop neighbor label visibility without overlap", async () => {
    const state = getReaderState();
    const toc = buildToc(state.pages);
    const graph = await ensureWikiGraph();
    const layout = buildConstellationLayout(state.pages, toc, graph.edges, PARAM_HUB_IDS);

    const refEntries = state.pages.filter((p) => isReferenceArchiveEntry(p));
    const expectedRefs = state.pages.filter(
      (p) => p.type === "param" || p.type === "source" || p.type === "pr",
    );
    expect(refEntries).toEqual(expectedRefs);
    expect(state.pages.length - refEntries.length).toBe(157);
    expect(refEntries.every((p) => p.type === "param" || p.type === "source" || p.type === "pr")).toBe(true);

    const primaryVisibleIds = new Set(layout.nodes.filter((n) => !n.isReferenceArchive).map((n) => n.id));
    expect(primaryVisibleIds.size).toBe(state.pages.length - refEntries.length);

    const spot = classifyConstellationSpotlight("kv-cache", layout.edges)!;
    const matchedIds = new Set(layout.nodes.map((n) => n.id));
    const placedLabels = solveVisibleConstellationLabels({
      nodes: layout.nodes,
      visibleNodeIds: primaryVisibleIds,
      getPos: (n) => ({ x: n.x, y: n.y }),
      activeId: "kv-cache",
      externalHoverId: null,
      spotlight: spot,
      matchedIds,
      queryNorm: "",
      zoom: 1,
      panX: 0,
      panY: 0,
    });

    expect(placedLabels.has("kv-cache")).toBe(true);
    const visiblePrimaryNeighbors = [...spot.neighborIds].filter((id) => primaryVisibleIds.has(id));
    const labeledNeighbors = visiblePrimaryNeighbors.filter((id) => placedLabels.has(id));
    // Core 1-hop neighbors survive AABB culling at zoom=1 thanks to priority boost + above/below 2-slot placement
    expect(labeledNeighbors.length).toBeGreaterThanOrEqual(
      Math.min(visiblePrimaryNeighbors.length, Math.ceil(visiblePrimaryNeighbors.length * 0.68)),
    );
    expect(placedLabels.has("paged-attention")).toBe(true);

    // Verify zero pairwise AABB overlap across all accepted labels
    const boxes = [...placedLabels.entries()].map(([id, item]) => {
      const node = layout.nodesById.get(id)!;
      const halfW = estimateStarLabelWidth(node.shortLabel, item.fontSize) * 0.5 + 1;
      const y1 = item.side === "above" ? item.labelY : item.labelY + 1.5;
      const y0 = y1 - (item.fontSize + 1.5);
      return { id, x0: node.x - halfW, x1: node.x + halfW, y0, y1 };
    });
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const overlaps = !(a.x1 < b.x0 || a.x0 > b.x1 || a.y1 < b.y0 || a.y0 > b.y1);
        expect(overlaps, `label overlap between ${a.id} and ${b.id}`).toBe(false);
      }
    }
  });
});
