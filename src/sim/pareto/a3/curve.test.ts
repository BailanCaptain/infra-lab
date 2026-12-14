import { describe, expect, it } from "vitest";
import { corpus } from "./corpus";
import { auditCurve, availableStatistics, interpolateCurve, queryCurve } from "./curve";

const row = (id: string) => corpus.series.find((s) => s.id === id)!;
const q = row("qwen-base-8k");
describe("public benchmark lookup", () => {
  it("keeps a recorded measurement distinct from a modelled load and from repeated rounds", () => {
    const g = row("glm-base-8k");
    expect(queryCurve(g, 32, "p95")).toMatchObject({
      kind: "observed",
      observations: [
        {
          ttftMs: 25988.1,
          tpotMs: 147.72,
          outputPerCard: 200.12 / 8,
          outputSelection: "first",
          outputReplicates: [200.12, 222.12, 221.44],
        },
      ],
    });
    const flash = row("flashnext-42");
    const result = queryCurve(flash, 128, flash.statistic);
    expect(result).toMatchObject({
      kind: "observed",
      observations: [
        { repeat: 1, outputPerCard: null },
        { repeat: 2, outputPerCard: null },
      ],
    });
    expect(auditCurve(flash, flash.statistic)).toBeUndefined();
  });
  it("does not extrapolate, fabricate P95 or silently mix statistics", () => {
    const ds = row("ds4-xllm-mtp");
    for (const t of [0, -2, 1.1, NaN]) expect(() => queryCurve(q, t, "p50")).toThrow();
    expect(queryCurve(q, 65, "p50").kind).toBe("unavailable");
    expect(queryCurve(ds, 8, "p95").kind).toBe("unavailable");
    expect(queryCurve(q, 4, "mean").kind).toBe("unavailable");
    expect(queryCurve({ ...q, window: "steady" }, 3, "p50").kind).toBe("unavailable");
    expect(queryCurve({ ...q, points: [q.points[0]!, q.points[3]!] }, 5, "p50").kind).toBe("unavailable");
  });
  it("returns observed sensitivity without inventing an interval for sparse curves", () => {
    const fit = queryCurve(q, 12, "p50");
    expect(fit.kind).toBe("interpolated");
    if (fit.kind !== "interpolated") throw Error("expected interpolation");
    expect(fit.audit?.count).toBe(5);
    expect(fit.stress!.low.ttftMs).toBeLessThan(fit.estimate.ttftMs);
    expect(fit.outputPerCard).toBe(fit.estimate.outputTps / 4);
    expect(fit.stress!.perCard!.high).toBe(fit.stress!.high.outputTps / 4);
    expect(queryCurve(row("glm-base-128k"), 3, "p50")).toMatchObject({ kind: "interpolated", stress: null });
  });
  it("orders the two percentiles and never infers a different service rate from the latency percentile", () => {
    for (const s of corpus.series.filter(
      (x) => x.statistic === "p50" && availableStatistics(x).includes("p95"),
    )) {
      for (let target = 1; target <= Math.max(...s.points.map((p) => p.concurrency)); target++) {
        if (s.points.some((p) => p.concurrency === target)) continue;
        const tail = interpolateCurve(s, s.points, target, "p95");
        const mid = interpolateCurve(s, s.points, target, "p50");
        expect(tail!.ttftMs).toBeGreaterThanOrEqual(mid!.ttftMs);
        expect(tail!.tpotMs).toBeGreaterThanOrEqual(mid!.tpotMs);
        expect(tail!.outputTps).toBe(mid!.outputTps);
      }
    }
  });
  it("changes neither an audit prediction nor its calibration points when its truth is modified", () => {
    for (const stat of ["p50", "p95"] as const) {
      for (const t of auditCurve(q, stat)!.tests) {
        const altered = {
          ...q,
          points: q.points.map((p) =>
            p.concurrency === t.concurrency
              ? { ...p, ttftMs: 1, tpotMs: 2, p95: { ttftMs: 3, tpotMs: 4 }, outputTps: 5 }
              : p,
          ),
        };
        const alt = auditCurve(altered, stat)!.tests.find((x) => x.concurrency === t.concurrency)!;
        expect(alt.prediction).toEqual(t.prediction);
        expect(alt.errors).not.toEqual(t.errors);
      }
    }
  });
});
it("retains mean, P50 and P90 on 910B2C with no invented P95", () => {
  const s = row("kimi-k3-4k");
  expect(availableStatistics(s)).toEqual(["mean", "p50", "p90"]);
  for (const [statistic, ttftMs] of [
    ["mean", 8494],
    ["p50", 3900],
    ["p90", 23703],
  ] as const)
    expect(queryCurve(s, 1, statistic)).toMatchObject({
      kind: "observed",
      observations: [{ ttftMs, outputTps: 4.53 }],
    });
  expect(queryCurve(s, 32, "p95").kind).toBe("unavailable");
  expect(queryCurve(s, 1024, "mean").kind).toBe("unavailable");
  expect(row("sgl-glm52-128k")).toMatchObject({
    inputKind: "approximate",
    sharedPrefix: 0.9,
    points: [{ ttftMs: 18020, tpotMs: 22.3 }],
  });
});
describe("有限请求数下的并发上限", () => {
  const s = row("kimi-k3-4k");
  // Two slots, four requests per client. Each wave spends 10 ms in
  // prefill and produces one more token in 90 ms. At C4/C6 only the
  // initial arrivals avoid the queue. Thus the mean residence factor
  // is 1.875 and 2.75, not 2 and 3.
  const synthetic = {
    ...s,
    output: 2,
    deployment: { mixed: { ranks: 2, dp: 2, tp: 1 } },
    launch: { maxSeqs: 1 },
    points: [1, 4, 6].map((concurrency, i) => ({
      concurrency,
      line: i + 1,
      requests: concurrency * 4,
      ttftMs: [10, 97.5, 185][i]!,
      tpotMs: 90,
      outputTps: Math.min(2, concurrency) * 20,
    })),
  };
  it("uses a finite queue when a bracket straddles the slot limit", () => {
    const pred = interpolateCurve(synthetic, synthetic.points, 2, "mean");
    expect(pred?.ttftMs).toBeCloseTo(10, 5);
    expect(pred?.tpotMs).toBeCloseTo(90, 5);
    expect(pred?.outputTps).toBeCloseTo(40, 5);
    const unsat = synthetic.points.map(({ requests: _, ...rest }) => rest);
    expect(interpolateCurve(synthetic, unsat, 2, "mean")?.ttftMs).toBeCloseTo(10 + 87.5 / 3);
  });
  it("uses anchor-only request counts and shares throughput across statistics", () => {
    const truth = s.points.find((p) => p.concurrency === 64)!;
    const anchors = s.points.filter((p) => p !== truth);
    const altered = {
      ...s,
      points: s.points.map((p) => (p === truth ? { ...truth, requests: 1, ttftMs: 1, outputTps: 1 } : p)),
    };
    const mean = interpolateCurve(s, anchors, 64, "mean")!;
    expect(mean).toEqual(interpolateCurve(altered, anchors, 64, "mean"));
    expect(mean.ttftMs).toBeLessThan(40000);
    for (const q of ["p50", "p90"] as const)
      expect(interpolateCurve(s, anchors, 64, q)?.outputTps).toEqual(mean.outputTps);
  });
  it("does not treat a missing median as an observed mean", () => {
    const withP90 = { ...s, points: s.points.map(({ p50: _, ...rest }) => rest) };
    expect(availableStatistics(withP90)).toEqual(["mean", "p90"]);
    expect(queryCurve(withP90, 3, "p50").kind).toBe("unavailable");
    expect(queryCurve(withP90, 3, "p90").kind).toBe("interpolated");
  });
});
it("reads a P95-only sweep without manufacturing an unreported P50 or fit", () => {
  const s = row("glm53-a2-triton-16384-1");
  expect(availableStatistics(s)).toEqual(["p95"]);
  expect(queryCurve(s, 8, "p95")).toMatchObject({
    kind: "observed",
    observations: [{ ttftMs: 3542.24, tpotMs: 43.33, outputTps: 180.02 }],
  });
  expect(queryCurve(s, 8, "p50").kind).toBe("unavailable");
  expect(queryCurve(s, 4, "p95").kind).toBe("unavailable");
});

describe("repeated closed-loop sweeps", () => {
  const s = row("qwen36-serving-16-12288-1024");
  it("retains all trials and estimates only on the grid of per-load medians", () => {
    const raw = queryCurve(s, 10, "mean");
    if (raw.kind !== "observed") throw Error();
    expect(raw.observations).toHaveLength(3);
    expect(availableStatistics(s)).toEqual(["mean", "p99"]);
    expect(queryCurve(s, 10, "p95").kind).toBe("unavailable");
    expect(queryCurve(s, 12, "mean")).toMatchObject({
      kind: "interpolated",
      anchors: [1, 5, 10, 16, 32],
      rounds: 3,
    });
    expect(queryCurve(s, 12, "p99").kind).toBe("interpolated");
    const audit = auditCurve(s, "mean")!;
    expect(audit.count).toBe(3);
    expect(audit.tests[1]!.truth.ttftMs).toBe(raw.observations.map((p) => p.ttftMs).sort((a, b) => a - b)[1]);
    expect(audit.allRounds).toBeLessThanOrEqual(audit.pass);
  });
  it("removes every observation of an audited concurrency and never fills in a missing round", () => {
    for (const stat of ["mean", "p99"] as const) {
      const altered = {
        ...s,
        points: s.points.map((p) =>
          p.concurrency === 10
            ? { ...p, ttftMs: 100000, tpotMs: 9000, outputTps: 1, p99: { ttftMs: 200000, tpotMs: 18000 } }
            : p,
        ),
      };
      expect(auditCurve(s, stat)!.tests[1]!.prediction).toEqual(
        auditCurve(altered, stat)!.tests[1]!.prediction,
      );
    }
    const incomplete = { ...s, points: s.points.slice(1) };
    expect(auditCurve(incomplete, "mean")).toBeUndefined();
    expect(queryCurve(incomplete, 12, "mean").kind).toBe("unavailable");
    expect(
      queryCurve({ ...s, points: s.points.map((p, i) => (i ? p : { ...p, requests: 51 })) }, 12, "mean").kind,
    ).toBe("unavailable");
    expect(
      queryCurve({ ...s, points: s.points.map((p, i) => (i ? p : { ...p, repeat: 20 })) }, 12, "mean").kind,
    ).toBe("unavailable");
    expect(queryCurve(row("qwen3-4b-dspark"), 6, "p95/mean").kind).toBe("unavailable");
  });
});
