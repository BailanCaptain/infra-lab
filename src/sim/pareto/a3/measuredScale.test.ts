import { expect, it } from "vitest";
import { corpus } from "./corpus";
import { jointCounts, marginalBounds } from "./jointBounds";
import { type MeasuredGoal, measuredScale } from "./measuredScale";

const series = (id: string) => corpus.series.find((s) => s.id === id)!;
const g: MeasuredGoal = {
  first: 150000,
  next: 200,
  qps: 1,
  reserve: 20,
  budget: 4,
  percentile: "P95",
  isolated: true,
};
const glm = series("glm52-matrix-4k");
it("separates the all-output projection from finite-request joint rates and retains the slowest repeat", () => {
  const r = measuredScale(glm, 64, g)!;
  expect(r.runs).toHaveLength(3);
  expect(r.runs.map((x) => [x.low, x.high, x.status])).toEqual(Array(3).fill([250, 256, "pass"]));
  expect(r).toMatchObject({
    status: "pass",
    requests: 256,
    cards: 8,
    slots: 1,
    required: 1.25,
    nominal: { replicas: 4, nodes: 4, cards: 32, totalConcurrency: 256, withinBudget: true },
    optimistic: { replicas: 4 },
    conservative: { replicas: 5, nodes: 5, cards: 40, totalConcurrency: 320, withinBudget: false },
  });
  expect(r.lowQps).toBeCloseTo(0.3103804894229174, 11);
  expect(r.highQps).toBeCloseTo(0.31782962116906743, 11);
  const reversed = measuredScale({ ...glm, points: glm.points.slice().reverse() }, 64, g)!;
  expect(reversed.conservative).toEqual(r.conservative);
  const miss = measuredScale(series("glm52-baseline-4k"), 64, g)!;
  expect(miss).toMatchObject({
    status: "miss",
    nominal: { replicas: 8 },
    conservative: null,
    optimistic: null,
  });
  const uncertain = measuredScale(glm, 64, { ...g, first: 110000, next: 135 })!;
  const fixed = measuredScale(glm, 64, { ...g, concurrency: 64 })!;
  expect(fixed.fixed).toMatchObject({ replicas: 1, withinBudget: true, rate: "miss" });
  expect(measuredScale(glm, 64, { ...g, concurrency: 256 })!.fixed?.rate).toBe("unknown");
  expect(measuredScale(glm, 64, { ...g, concurrency: 320 })!.fixed).toMatchObject({
    rate: "pass",
    withinBudget: false,
  });
  expect(measuredScale(glm, 64, { ...g, concurrency: 255 })!.fixed).toBeNull();
  expect(uncertain.status).toBe("unknown");
  expect(uncertain.conservative).toBeNull();
});
it("keeps rounded means distinct from measured tail latency and separates nodes from physical cards", () => {
  const s = series("qwen3-4b-baseline");
  const r = measuredScale(s, 1, { ...g, qps: 1, first: 100, next: 60, isolated: false })!;
  expect(r).toMatchObject({
    status: "unknown",
    conservative: null,
    slots: 8,
    nominal: { replicas: 7, nodes: 1 },
  });
  expect(r.runs.every((x) => x.first.status === "pass" && x.next.status === "unknown")).toBe(true);
  const solo = measuredScale(s, 1, { ...g, first: 100, next: 2000 })!;
  expect(solo).toMatchObject({ status: "pass", conservative: { nodes: 8, cards: 8, withinBudget: false } });
  expect(measuredScale(series("glm-base-8k"), 1, g)).toMatchObject({ requests: 16, equalArms: true });
});
it("excludes incomplete protocols, missing physical card assignments, mixed replicates and new concurrency", () => {
  for (const s of [
    { ...glm, outputCap: 1024 },
    { ...glm, points: [{ ...glm.points[0]!, requests: 32 }] },
    { ...glm, points: [{ ...glm.points[0]!, outputReplicates: [2, 3] }] },
    { ...glm, cards: null },
    { ...glm, source: "new" },
  ])
    expect(measuredScale(s, 64, g)).toBeUndefined();
  expect(measuredScale(series("coder-low"), 32, g)).toBeUndefined();
  expect(measuredScale(glm, 32, g)).toBeUndefined();
  expect(() => measuredScale(glm, 64, { ...g, reserve: 100 })).toThrow();
  let count = 0;
  for (const s of corpus.series)
    for (const c of new Set(s.points.map((p) => p.concurrency))) {
      const r = measuredScale(s, c, g);
      if (!r) continue;
      expect(r.lowQps).toBeLessThanOrEqual(r.highQps);
      expect(r.highQps).toBeLessThanOrEqual(r.totalQps + r.halfUnit / r.output + Number.EPSILON);
      count++;
    }
  expect(count).toBeGreaterThanOrEqual(60);
});
it("encloses actual request counts without assuming independence or inferring P95 from a failed P99", () => {
  let seed = 123112;
  const draw = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return 1 + (seed % 10000) / 1000;
  };
  const round = (x: number) => Math.round(x * 100) / 100;
  for (const n of [1, 2, 3, 4, 8, 16, 21, 24, 50, 64, 101, 256, 1024]) {
    const rows = Array.from({ length: n }, () => draw()).sort((a, b) => a - b);
    const quantile = (p: number) => {
      const k = ((n - 1) * p) / 100;
      return rows[Math.floor(k)]! + (k % 1) * (rows[Math.ceil(k)]! - rows[Math.floor(k)]!);
    };
    const mean = round(rows.reduce((x, y) => x + y) / n);
    for (const qs of [[], [50], [50, 99], [50, 90, 95, 99]]) {
      const summary = { mean, quantiles: qs.map((p) => [p, round(quantile(p))] as const) };
      for (const percentile of [50, 95, 99])
        for (const t of [
          1,
          quantile(percentile),
          round(quantile(percentile)),
          mean - 0.006,
          mean,
          mean + 0.006,
          11,
          500,
        ]) {
          const b = marginalBounds(n, summary, t, percentile, 0.005);
          const actual = rows.filter((x) => x <= t).length;
          expect(b.low).toBeLessThanOrEqual(actual);
          expect(b.high).toBeGreaterThanOrEqual(actual);
          if (b.status !== "unknown") expect(b.status === "pass").toBe(quantile(percentile) <= t);
        }
    }
  }
  expect(
    marginalBounds(
      256,
      {
        quantiles: [
          [50, 10],
          [99, 100],
        ],
      },
      35,
      95,
      0,
    ).status,
  ).toBe("unknown");
  expect(marginalBounds(64, { quantiles: [[95, 10]] }, 10, 95, 0.005).status).toBe("unknown");
  expect(jointCounts(256, { low: 250, high: 256 }, { low: 250, high: 256 })).toEqual({ low: 244, high: 256 });
  expect(() =>
    marginalBounds(
      10,
      {
        quantiles: [
          [95, 12],
          [99, 8],
        ],
      },
      12,
      95,
      0,
    ),
  ).toThrow();
  expect(() => marginalBounds(Number.MAX_SAFE_INTEGER, { mean: 2, quantiles: [] }, 12, 95, 0)).toThrow();
});

it("counts individual paired requests for the 2033/2034 decode fixture without crossing runs or engines", () => {
  const r = measuredScale(series("qwen35-4b-vllm-rc2"), 16, { ...g, first: 1800, next: 16.75 })!;
  expect(r).toMatchObject({ status: "pass", exact: true, inputKind: "approximate", requests: 48 });
  expect(r.runs.map((p) => p.low)).toEqual([45, 45, 44]);
  expect(r.runs.map((p) => p.high)).toEqual([45, 45, 44]);
  expect(r.lowQps).toBeCloseTo(0.42538, 5);
  expect(r.highQps).toBe(r.lowQps);
  expect(r.runs.every((p) => p.bounds.low <= p.low && p.low <= p.bounds.high)).toBe(true);
  const fixtures = corpus.series.filter((s) => s.points.some((p) => p.timingsMs));
  expect(fixtures).toHaveLength(6);
  // Cross-check each distinct empirical threshold, including ties and
  // dimensions that move in opposite directions across the same requests.
  for (const s of fixtures)
    for (const p of s.points) {
      const pairs = p.timingsMs!;
      for (const [i, [first]] of pairs.entries()) {
        const next = pairs[pairs.length - 1 - i]![1];
        const counts = measuredScale(s, 16, { ...g, first, next })!.runs.find((x) => x.repeat === p.repeat)!;
        const passed = pairs.filter(([a, b]) => a <= first && b <= next).length;
        expect(counts.low).toBe(passed);
        expect(counts.high).toBe(passed);
      }
    }
});
