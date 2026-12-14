import { describe, expect, it } from "vitest";
import { type A3Scenario, predictA3 } from "./predict";

const base: A3Scenario = {
  model: "Qwen3-Coder-30B-A3B-Instruct",
  tp: 4,
  expertParallel: true,
  concurrency: 32,
  requests: 100,
  inputTokens: 2048,
  outputTokens: 2048,
  prefillBudget: 16384,
};

describe("A3 W8A8 finite workloads", () => {
  it("normalizes service output by allocated cards and by used dies independently", () => {
    for (const tp of [1, 2, 4] as const) {
      const p = predictA3({ ...base, tp, expertParallel: false });
      expect(p.outputPerSecond).toBeCloseTo((100 * 2048 * 1000) / p.elapsedMs);
      expect(p.outputPerDie * tp).toBeCloseTo(p.outputPerSecond);
      expect(p.outputPerCard * (tp === 4 ? 2 : 1)).toBeCloseTo(p.outputPerSecond);
    }
  });
  it("weights the partial wave by requests for latency but by elapsed time for throughput", () => {
    const all = predictA3(base),
      full = predictA3({ ...base, requests: 32 }),
      tail = predictA3({ ...base, requests: 4 });
    expect(all.elapsedMs).toBeCloseTo(3 * full.elapsedMs + tail.elapsedMs);
    expect(all.ttftMs).toBeCloseTo((96 * full.ttftMs + 4 * tail.ttftMs) / 100);
    expect(all.tpotMs).toBeCloseTo((96 * full.tpotMs + 4 * tail.tpotMs) / 100);
    expect(full.elapsedMs).toBeCloseTo(full.ttftMs + (base.outputTokens - 1) * full.tpotMs);
  });
  it("replays a known double slowdown without throughput labels", () => {
    const scenario = { ...base, inputTokens: 8192, outputTokens: 512, concurrency: 4, requests: 20 };
    const a = predictA3(scenario);
    const anchor = { scenario, ttftMs: 2 * a.ttftMs, tpotMs: 2 * a.tpotMs };
    const p = predictA3(base, anchor);
    const raw = predictA3(base);
    expect(p.outputPerCard).toBeCloseTo(raw.outputPerCard / 2);
    expect(p.ttftMs).toBeCloseTo(raw.ttftMs * 2);
    expect(p.tpotMs).toBeCloseTo(raw.tpotMs * 2);
    expect(() => predictA3({ ...base, tp: 2 }, anchor)).toThrow(/校准/);
    expect(() => predictA3(base, { ...anchor, tpotMs: 0 })).toThrow(/校准/);
  });
  it("only changes decode rounds when EAGLE3 emitted length changes", () => {
    const scenario = { ...base, model: "Qwen3-8B", tp: 2, expertParallel: false } as const;
    const slow = predictA3({ ...scenario, eagle: { steps: 3, emitted: 1 } });
    const fast = predictA3({ ...scenario, eagle: { steps: 3, emitted: 2 } });
    expect(fast.ttftMs).toEqual(slow.ttftMs);
    expect(fast.tpotMs).toBeLessThan(slow.tpotMs);
    expect(fast.outputPerCard).toBeGreaterThan(slow.outputPerCard);
  });
  it("rejects unsupported workloads and impossible KV footprints", () => {
    for (const patch of [
      { hardware: "910B" },
      { tp: 1, expertParallel: false, concurrency: 100 },
      { inputTokens: 0 },
      { outputTokens: 1 },
      { requests: NaN },
      { prefillBudget: 512 },
      { tp: 1 },
      { tp: 8 },
      { requests: 2000, concurrency: 2000 },
      { eagle: { steps: 3, emitted: 5 } },
      { model: "other" },
    ]) {
      expect(() => predictA3({ ...base, ...patch } as A3Scenario)).toThrow();
    }
  });
});
