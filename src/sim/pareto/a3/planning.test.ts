import { describe, expect, it } from "vitest";
import { example, pairedQuota, planCapacity } from "./planning";

describe("A3 measured deployment planning", () => {
  it("uses the slower rate and both latency constraints before minimizing nodes", () => {
    const result = planCapacity(example)!;
    expect(result).toMatchObject({
      perNode: 8,
      groupCards: 4,
      demand: 1024,
      required: 1280,
      availableCards: 24,
      slots: 2,
    });
    expect(result.rows).toHaveLength(7);
    expect(result.best).toMatchObject({
      concurrency: 16,
      first: 5963.06,
      next: 58.46,
      rate: 257.01,
      replicas: 5,
      activeCards: 20,
      nodes: 3,
    });
    expect(result.best!.perCard).toBeCloseTo(64.2525);
    expect(result.best!.capacity).toBeCloseTo(4.01578);
    expect(result.best!.budgetCapacity).toBeCloseTo(4.81894);
    expect(planCapacity({ ...example, first: 5963.05 })!.best?.concurrency).toBe(8);
    expect(planCapacity({ ...example, next: 58.45 })!.best?.concurrency).toBe(8);
    // 5963.06 / 58.46 are the rounded C16 report values. A tie is undecided, not a pass.
    expect(planCapacity({ ...example, first: 5963.06, next: 58.46 })!.best?.concurrency).toBe(8);
    expect(planCapacity({ ...example, first: 5963.07, next: 58.47 })!.best?.concurrency).toBe(16);
    expect(planCapacity({ ...example, percentile: "P50" })!.best?.first).toBe(3320.41);
  });
  it("keeps the user's fleet cap separate from the throughput-optimal concurrency", () => {
    const r = planCapacity({ ...example, concurrency: 8 })!;
    expect(r.fixed?.rows.map(({ concurrency, replicas }) => [concurrency, replicas])).toEqual([
      [2, 4],
      [4, 2],
      [8, 1],
    ]);
    expect(r.fixed?.underTarget).toBe(true);
    expect(r.fixed?.best).toMatchObject({ concurrency: 2, replicas: 4, nodes: 2, cards: 16 });
    expect(r.fixed!.best!.highQps).toBeLessThan(1);
    expect(r.bestJoint!.concurrency * r.bestJoint!.joint.conservativeReplicas!).toBe(96);
    const expanded = planCapacity({ ...example, concurrency: 96 })!.fixed!;
    expect(expanded.best).toMatchObject({ concurrency: 16, replicas: 6, nodes: 3, cards: 24 });
    expect(expanded.best!.lowQps).toBeCloseTo(5.27, 2);
    expect(expanded.underTarget).toBe(false);
    expect(expanded.targetQps).toBe(5);
    expect(expanded.best!.covers).toBe(true);
  });
  it("only compares exact equal per-replica client counts that fit, with both latency thresholds", () => {
    const cap = (concurrency: number, overrides: Partial<typeof example> = {}) =>
      planCapacity({ ...example, concurrency, ...overrides })!.fixed!;
    expect(cap(8, { isolated: true }).rows.map((r) => r.replicas)).toEqual([2, 1]);
    expect(cap(8, { budget: 1, isolated: true }).best?.concurrency).toBe(8);
    expect(cap(7).rows).toEqual([]);
    expect(cap(7).underTarget).toBe(false);
    expect(cap(8, { first: 1 }).best).toBeNull();
    expect(cap(8, { first: 1 }).underTarget).toBe(false);
    expect(cap(8, { qps: 0.1 }).best?.covers).toBe(true);
    expect(cap(8, { qps: 0.68, reserve: 0 }).underTarget).toBe(false);
    expect(cap(8, { qps: 0.68, reserve: 0 }).best?.covers).toBe(false);
    expect(planCapacity({ ...example, concurrency: 8, output: 1024 })!.fixed).toBeNull();
    expect(planCapacity(example)!.fixed).toBeNull();
  });
  it("keeps rounded ties at the SLA visible as undecided and never auto-selects them", () => {
    const tie = planCapacity({ ...example, first: 5963.06, next: 58.46, concurrency: 16 })!;
    const c16 = tie.rows.find((r) => r.concurrency === 16)!;
    expect(c16).toMatchObject({ support: "unknown", meets: false });
    expect(tie.rows.find((r) => r.concurrency === 8)).toMatchObject({ support: "pass", meets: true });
    expect(tie.rows.find((r) => r.concurrency === 32)).toMatchObject({ support: "miss", meets: false });
    expect(tie.best?.concurrency).toBe(8);
    expect(tie.bestJoint?.concurrency).not.toBe(16);
    expect(tie.fixed?.rows.find((r) => r.concurrency === 16)).toMatchObject({
      support: "unknown",
      meets: false,
      covers: false,
    });
    const row = (overrides: Partial<typeof example>) =>
      planCapacity({ ...example, ...overrides })!.rows.find((r) => r.concurrency === 16)!.support;
    expect(row({ first: 5963.06, next: 58.47 })).toBe("unknown");
    expect(row({ first: 5963.07, next: 58.47 })).toBe("pass");
    expect(row({ next: 58.45 })).toBe("miss");
    expect(row({})).toBe("pass");
    expect(pairedQuota({ ...example, first: 5963.06, next: 58.46 }, 16)).toMatchObject({
      kind: "measured",
      support: "unknown",
    });
    const measured16 = pairedQuota(example, 16)!;
    expect(measured16).toMatchObject({ kind: "measured", support: "pass" });
    expect(measured16.joint?.lowQps).toBeCloseTo(0.878435, 6);
    expect(pairedQuota(example, 12)).toMatchObject({ kind: "interpolated", support: "pass", joint: null });
    expect(pairedQuota({ ...example, next: 40 }, 12)).toMatchObject({
      kind: "interpolated",
      support: "miss",
      joint: null,
    });
    expect(pairedQuota(example, 128)).toMatchObject({ kind: "outside", support: null, joint: null });
    const onlyUnknown = planCapacity({
      ...example,
      concurrency: 16,
      isolated: true,
      budget: 1,
      first: 5963.06,
      next: 58.46,
    })!.fixed!;
    expect(onlyUnknown.rows).toHaveLength(1);
    expect(onlyUnknown.rows[0]?.support).toBe("unknown");
    expect(onlyUnknown.best).toBeNull();
    expect(onlyUnknown.hasUnknown).toBe(true);
    expect(onlyUnknown.underTarget).toBe(false);
  });
  it("accounts for idle cards and continues reporting demand past the node limit", () => {
    const plan = planCapacity({ ...example, isolated: true })!;
    expect(plan).toMatchObject({
      slots: 1,
      availableCards: 12,
      best: { replicas: 5, nodes: 5, activeCards: 20 },
    });
    expect(plan.floorRate).toBeCloseTo(106.67);
    expect(plan.best!.budgetCapacity).toBeCloseTo(2.40947);
    expect(planCapacity({ ...example, budget: 1 })!.best?.nodes).toBe(3);
  });
  it("rounds up once at replica boundaries", () => {
    const qps = (257.01 * 3 * 0.8) / 256;
    expect(planCapacity({ ...example, qps })!.best?.replicas).toBe(3);
    expect(planCapacity({ ...example, qps: qps + 0.00001 })!.best?.replicas).toBe(4);
    expect(planCapacity({ ...example, reserve: 0 })!.best?.replicas).toBe(4);
  });
  it("distinguishes unachieved SLOs from missing measurements", () => {
    const long = planCapacity({ ...example, input: 131072 })!;
    expect(long.rows).toHaveLength(3);
    expect(long.best).toBeUndefined();
    expect(planCapacity({ ...example, input: 131072, first: 20000 })!.best?.concurrency).toBe(1);
    const glm = planCapacity({ ...example, model: "glm" })!;
    expect(glm.best).toMatchObject({ concurrency: 4, first: 3873.47, rate: 98.57, replicas: 13, nodes: 13 });
    expect(glm.groupCards).toBe(8);
    expect(planCapacity({ ...example, model: "glm", input: 131072 })!.rows).toHaveLength(3);
    for (const change of [
      { model: "deepseek" },
      { device: "a2-64g" },
      { device: "950dt-128g" },
      { input: 8191 },
      { output: 1024 },
    ] as const) {
      const gap = planCapacity({ ...example, ...change, isolated: true })!;
      expect(gap.rows).toEqual([]);
      expect(gap.best).toBeUndefined();
      expect(gap.floorRate).toBeCloseTo(gap.required / 24);
    }
  });
  it("rejects invalid inputs and excessive context", () => {
    for (const change of [
      { budget: 0 },
      { input: 0 },
      { qps: NaN },
      { output: 0.5 },
      { next: Infinity },
      { reserve: 100 },
      { input: 262144 },
    ]) {
      expect(planCapacity({ ...example, ...change })).toBeNull();
    }
  });
});
