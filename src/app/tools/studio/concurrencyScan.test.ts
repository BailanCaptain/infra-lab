import { expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { scoreService } from "../../../sim/pareto/a3/serviceWindow";
import { runInBrowser } from "./browserExperiment";
import { runScan, scanLevels, scoreScan } from "./concurrencyScan";
import { defaultLoad } from "./performance";
import { starter } from "./plan";

const m = getCatalogModel("qwen3-8b")!;
const s = starter(m);
const w = { ...defaultLoad, concurrency: 7, input: 129, output: 7 };

it("anchors at the requested total even between powers of two and respects the replay cap", () => {
  expect(scanLevels(8)).toEqual([1, 2, 4, 8, 16, 32, 64]);
  for (const c of [1, 2, 3, 7, 8, 13, 2049, 40000, 65536]) {
    const levels = scanLevels(c);
    expect(levels).toContain(c);
    expect(levels).toEqual([...new Set(levels)].sort((a, b) => a - b));
    expect(levels.every((n) => Number.isInteger(n) && n > 0 && n <= 65536)).toBe(true);
    expect(levels.length).toBeLessThanOrEqual(7);
  }
  for (const invalid of [-1, 0, NaN, Infinity, 1.5, 65537]) expect(() => scanLevels(invalid)).toThrow();
});

it.each(["mixed", "replicas", "pd"])(
  "matches the full replay for %s, including queueing, physical card count and client slots",
  (kind) => {
    const configuration = {
      m,
      w,
      s: {
        ...s,
        instanceCount: kind === "replicas" ? 2 : 1,
        split: kind === "pd",
        connector: "MooncakeConnectorV1" as const,
      },
    };
    const progress: number[] = [];
    const scan = runScan(configuration, (n) => progress.push(n));
    const { points } = scoreScan(scan, w);
    expect(progress).toEqual(points.map((_, i) => i + 1));
    expect(scan.levels).toHaveLength(scanLevels(7).length);
    const ref = runInBrowser({
      experiment: {
        configuration,
        requests: 28,
        arrival: "burst",
        ...(kind === "pd" ? { sweep: true } : { kvSweep: true }),
      },
    });
    const matched = points.find((p) => p.concurrency === 7)!;
    expect(matched.score).toEqual(scoreService(ref.profile, w));
    expect(matched.sources).toEqual(ref.sources);
    expect(matched.sources.groups.map((g) => g.name)).toEqual(
      kind === "pd" ? ["Prefill", "Decode"] : ["混部"],
    );
    for (const row of matched.sources.groups) {
      const ms = Object.values(row.ms!).reduce((n, x) => n + x, 0);
      expect(ms).toBeGreaterThan(0);
      for (const source of ["sample", "proxy", "estimate", "interpolation"] as const) {
        const aggregated = row.operators.filter((q) => q.basis === source).reduce((t, q) => t + q.us, 0);
        expect(aggregated / 1000).toBeCloseTo(row.ms![source], 6);
      }
      if (ref.mode === "mixed") expect(ms).toBeCloseTo(ref.elapsedMs * ref.busyFraction * ref.instances, 6);
      else
        expect(ms).toBeCloseTo(
          ref.elapsedMs * (row.name === "Prefill" ? ref.prefill : ref.decode).busyFraction,
          6,
        );
    }
    expect(matched.rate).toBeCloseTo(ref.outputPerSecond, 10);
    expect(matched.rate / scan.cards).toBeCloseTo(ref.outputPerCard, 10);
    expect(matched.score.total).toBe(28);
    expect(scan.link).toBe(ref.mode === "pd" ? ref.minimumGiBps : null);
    const strict = scoreScan(scan, { ...w, first: 0.001 });
    expect(strict.fastest).toBeNull();
    expect(strict.minimum).toBeNull();
    expect(strict.points.every((p) => p.score.pass === 0)).toBe(true);
    expect(configuration.w).toEqual(w);
  },
);
it("keeps one-token TPOT undefined and recomputes SLA thresholds without rerunning the simulator", () => {
  const scan = runScan({ m, s, w: { ...w, output: 1 } });
  const scored = scoreScan(scan, { ...w, output: 1, first: 1e6, qps: 0.001, next: 0.001 });
  expect(scored.points.every((p) => p.next === null && p.score.meetsLatency)).toBe(true);
  expect(scored.minimum?.concurrency).toBe(1);
  expect(scored.fastest?.score.goodQps).toBe(Math.max(...scored.points.map((p) => p.score.goodQps)));
  const busy = scoreScan(scan, { ...w, output: 1, first: 1e6, qps: 1e6 });
  expect(busy.minimum).toBeNull();
  expect(busy.fastest).not.toBeNull();
});
it("keeps the curve but never names an over-budget layout as the minimum passing concurrency", async () => {
  const pd = { m, s: { ...s, split: true, connector: "MooncakeConnectorV1" as const }, w };
  const scan = runScan(pd);
  expect(scan.nodes).toBe(2);
  const loose = { ...w, first: 1e6, next: 1e6, qps: 0.001 };
  const within = scoreScan(scan, { ...loose, budget: 2 });
  expect(within).toMatchObject({ nodes: 2, withinBudget: true });
  expect(within.minimum).not.toBeNull();
  const over = scoreScan(scan, { ...loose, budget: 1 });
  expect(over).toMatchObject({ nodes: 2, withinBudget: false, minimum: null });
  expect(over.fastest).toEqual(within.fastest);
  expect(over.points).toEqual(within.points);
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { ConcurrencyResults } = await import("./ConcurrencyResults");
  const html = (budget: number) =>
    renderToStaticMarkup(
      createElement(ConcurrencyResults, { data: scan, w: { ...loose, budget }, set: () => {} }),
    );
  expect(html(1)).toContain("当前布局需要 2 个节点，超过 1 个节点的上限。以下曲线仅供性能对照。");
  expect(html(1)).not.toContain("所有档位均超出时延上限");
  expect(html(1)).not.toContain("最低达标并发");
  expect(html(2)).toContain("最低达标并发");
  expect(html(2)).not.toContain("节点的上限");
});
it("rejects blocked loads rather than returning a partial or zero curve", () => {
  expect(() => runScan({ m, s, w: { ...w, input: 1048576 } })).toThrow();
  expect(() => runScan({ m, s: { ...s, cardId: "a2-64g" }, w })).toThrow();
});
