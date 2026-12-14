import { expect, it } from "vitest";
import catalog from "../../src/sim/pareto/a3/forwardCatalog.json";
import { qwenBreakdown } from "../../src/sim/pareto/a3/forwardReplay";
import { forwardTraces, traceStats } from "../../src/sim/pareto/a3/forwardWindows";
import { auditWindows } from "./forwardAudit";

it("reconciles all timing partitions with the half-open device intervals", () => {
  const r = auditWindows();
  expect(r.traces.map(({ model, phase }) => ({ model, phase }))).toEqual(catalog);
  expect(r.traces.map((t) => t.stats.n)).toEqual([60, 60, 79, 63, 63]);
  for (const t of r.traces) {
    const sum = (x: Record<string, number>) => Object.values(x).reduce((n, s) => n + s, 0);
    expect(sum(t.stats.budget)).toBe(t.spanNs);
    expect(t.stats.slices.map(sum)).toEqual(t.layerNs);
    expect(t.stats.slices.reduce((a, s) => a + s.communication + s.overlap, 0)).toBe(t.commNs);
    expect(t.sha256).toMatch(/^[a-f0-9]{64}$/);
  }
  const glm = r.traces[2]!;
  expect(glm.stats.budget.overlap).toBe(555280);
  expect(glm.stats.slowest).toBe(77);
  expect(glm.leaders[77]?.[1]).toEqual({ op: "ApplyTopKTopPCustom", ns: 546140 });
  expect(glm.special["77"]?.rejection_random_sample_kernel).toBe(2320);
  const ds = r.traces[1]!;
  expect(ds.aiCpuNs).toBeGreaterThan(0.9 * ds.spanNs);
  expect(ds.stats.budget.aiCpu).toBeLessThan(0.01 * ds.spanNs);
  expect(() => traceStats({ ...glm, spanNs: glm.spanNs + 1 })).toThrow();
  const invalid = [...glm.breakdown.commNs];
  invalid[0]! += 1;
  expect(() => traceStats({ ...glm, breakdown: { ...glm.breakdown, commNs: invalid } })).toThrow();
});
const decode = forwardTraces.find((t) => t.model === "Qwen3-32B" && t.phase === "decode")!;
const prefill = forwardTraces.find((t) => t.model === "Qwen3-32B" && t.phase === "prefill")!;
it("excludes logits and does not normalize each duplicated collective row as an extra call", () => {
  const d = qwenBreakdown(decode);
  expect(d.charges.some((c) => c.stage === "head")).toBe(false);
  expect(decode.commRows).toBe(252);
  expect(decode.distinctComm).toBe(126);
  expect(decode.commNs * 2).toBe(decode.rawCommNs);
  expect(d.rows.find((r) => r.key === "comm")!.actual).toBeCloseTo(50.38, 2);
  expect(d.rows.filter((r) => r.changed).map((r) => r.key)).toEqual(["norm"]);
  expect(d.target).toBeCloseTo(231.19, 2);
  expect(d.baseline.errorPercent).toBeCloseTo(-27.1, 2);
  expect(qwenBreakdown(decode, 512).baseline.us).toBeLessThan(d.baseline.us);
  expect(() => qwenBreakdown(decode, NaN)).toThrow();
  expect(() => qwenBreakdown(forwardTraces[0]!)).toThrow();
});
it("keeps observed component durations out of estimated prices and detects cancellation", () => {
  const v = qwenBreakdown(prefill);
  expect(v.rows.filter((r) => r.changed).map((r) => r.key)).toEqual([
    "norm",
    "rope",
    "cache",
    "attention",
    "comm",
  ]);
  expect(v.target).toBeCloseTo(2621.43, 2);
  expect(v.baseline.errorPercent).toBeCloseTo(5.56, 2);
  expect(v.baseline.absoluteComponentPercent).toBeCloseTo(21.61, 2);
  expect(v.conditional.errorPercent).toBeCloseTo(3.71, 2);
  expect(v.conditional.absoluteComponentPercent).toBeCloseTo(8.6, 2);
  expect(prefill.micro?.attention?.seqEnds).toBe("4104,4112");
  const alt = qwenBreakdown({ ...prefill, groupsNs: { ...prefill.groupsNs, rope: 1 } });
  expect(alt.conditional.us).toBe(v.conditional.us);
  expect(alt.baseline.us).toBe(v.baseline.us);
  expect(alt.conditional.absoluteComponentPercent).not.toBe(v.conditional.absoluteComponentPercent);
});
