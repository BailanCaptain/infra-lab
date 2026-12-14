import { describe, expect, it } from "vitest";
import { completionMarks, fitCompletionClock, timed } from "./completionClock";

const line = (count: number, time: string) => " | " + count + "/4 [" + time + "<?, ?it/s]";
const start = line(0, "00:00"),
  end = line(4, "1:02:03");
describe("closed loop completion clock", () => {
  it("does not infer individual latencies between sparse progress refreshes", () => {
    const log = [start, line(1, "00:12"), line(3, "01:50"), end, end].join("\r");
    expect(completionMarks(log, 4, 3723810)).toEqual([
      { count: 1, elapsedMs: 12500 },
      { count: 3, elapsedMs: 110500 },
      { count: 4, elapsedMs: 3723810 },
    ]);
    for (const text of [
      log + log,
      start + line(1, "00:60") + end,
      start + line(3, "00:32") + line(2, "00:33") + end,
      start + line(1, "00:15"),
      end,
      start + line(4, "00:55"),
    ])
      expect(() => completionMarks(text, 4, 3723810)).toThrow();
  });
  it("identifies two positive phase scales and keeps the single-factor baseline", () => {
    const costs = [
      [10, 0],
      [10, 30],
      [60, 45],
      [70, 80],
    ] as const;
    const marks = costs.map(([p, d], i) => ({ count: i + 1, elapsedMs: 2 * p + 3 * d }));
    const r = fitCompletionClock(costs, marks);
    expect(r.total.meanAbsoluteMs).toBeGreaterThan(0);
    expect(r.split!.scale.prefill).toBeCloseTo(2, 11);
    expect(r.split!.scale.decode).toBeCloseTo(3, 11);
    expect(r.split!.maxAbsoluteMs).toBeLessThan(1e-9);
    expect(timed([40, 20], r.split!.scale)).toBeCloseTo(140, 9);
    expect(() => fitCompletionClock(costs, marks.slice(0, 2))).toThrow();
    expect(() => fitCompletionClock([...costs].reverse(), marks)).toThrow();
  });
  it("rejects rank-deficient, missing-phase and negative solutions", () => {
    const marks = [
      { count: 1, elapsedMs: 20 },
      { count: 2, elapsedMs: 90 },
    ];
    for (const costs of [
      [
        [1, 0],
        [10, 0],
      ],
      [
        [1, 5],
        [10, 50.000000000001],
      ],
      [
        [1, 1],
        [1, 2],
      ],
    ] as const) {
      const r = fitCompletionClock(costs, marks);
      expect(r.split).toBeNull();
      expect(r.reason).toBeTruthy();
    }
  });
});
