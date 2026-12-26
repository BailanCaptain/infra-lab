import { describe, expect, it } from "vitest";
import { poolState, referenceCount, type Study } from "./demonstration";
import { protocol, replay, starting, validReply } from "./replay";
import { floodBudgets, prefixRun, simulateGame } from "./scenarios";
import { TeachingBlockPool } from "./teachingBlockPool";

describe("跨院挑战复算同一条物理轨迹", () => {
  it("洪峰用排队到首词与最大词间隔联合判定，平均 TPOT 不能替代最大停顿", async () => {
    const base = starting(1);
    expect(floodBudgets()).toEqual([224, 256, 288, 320]);
    const [low, ok, high] = await Promise.all(
      [192, 256, 352].map((budget) => simulateGame({ ...base, budget })),
    );
    expect(low!.passed).toBe(false);
    expect(ok!.passed).toBe(true);
    expect(high!.passed).toBe(false);
    expect(ok!.readings[2]!.value).toBeCloseTo(5.23, 2);
    expect(high!.readings[0]!.value).toBe(13);
    expect(high!.readings[2]!.value).toEqual(ok!.readings[2]!.value);
    for (const { rows } of ok!.trace) expect(rows).toBeLessThanOrEqual(256);
  });
  it("第十七格不足以让两路同时扩容，十八格只占用三步", async () => {
    for (const extra of [0, 1, 2] as const) {
      const settings = { ...starting(2), extra };
      const r = await simulateGame(settings);
      expect(r.readings.slice(0, 2).map((x) => x.value)).toEqual(extra === 2 ? [0, 3] : [1, 5]);
      expect(r.trace).toHaveLength(extra === 2 ? 3 : 5);
      expect(r.passed).toBe(extra === 2);
      expect(r.trace.map((t) => t.pages!.length)).toEqual(extra === 2 ? [16, 18, 18] : [16, 9, 9, 9, 9]);
      expect(r.trace.map((t) => t.evicted).filter(Boolean)).toEqual(extra === 2 ? [] : [1]);
      expect(replay(r, 1).tick).toBe(r.trace.at(-1));
      expect(replay(r, 0).tick).toBe(r.trace[0]);
    }
  });
  it("17 格时 A 先写入外接页再抢占 B，16 格时必须先归还 B 的页", async () => {
    for (const extra of [0, 1, 2] as const) {
      const result = await simulateGame({ ...starting(2), extra });
      const [prefill, next, decode] = result.trace;
      const first = prefill!.tables!;
      expect(first).toEqual([
        { owner: "A", pages: [0, 1, 2, 3, 4, 5, 6, 7] },
        { owner: "B", pages: [8, 9, 10, 11, 12, 13, 14, 15] },
      ]);
      const expectedA = [...first[0]!.pages, extra === 0 ? 8 : 16];
      expect(next!.tables![0]!.pages).toEqual(expectedA);
      expect(decode!.tables![0]!.pages).toEqual(expectedA);
      if (extra === 2) expect(next!.tables![1]!.pages).toEqual([...first[1]!.pages, 17]);
      else expect(next!.tables).toHaveLength(1);
      for (const step of result.trace) {
        const ids = step.tables!.flatMap((t) => t.pages);
        expect(step.pages).toEqual(ids.sort((a, b) => a - b));
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids.every((id) => id >= 0 && id < 16 + extra)).toBe(true);
      }
    }
  });
  it("同一前缀重复引用不重复收费，256 和 257 词只差一个位置却少算 127 词", async () => {
    const x = prefixRun(256, true),
      y = prefixRun(257, true);
    expect(x.a.cached).toBe(128);
    expect(x.a.prefill - y.a.prefill).toBe(127);
    expect(y.a.blocks).toEqual([0, 1, 2]);
    expect(y.b!.blocks).toEqual([0, 1, 3]);
    expect(y.physical).toBe(4);
    expect(prefixRun(257, false).b).toBeNull();
    const settings = { ...starting(3), tokens: 257 as const };
    const r = await simulateGame(settings);
    expect(r.passed).toBe(true);
    const sample = (progress: number): Study => ({
      act: 5,
      phase: 1,
      chapter: 21,
      progress,
      game: { ...replay(r, progress), settings },
    });
    expect([0.3, 0.6, 0.9, 0.6].map((t) => referenceCount(sample(t)))).toEqual([1, 2, 1, 2]);
    expect([...poolState(sample(0.6)).keys()].filter((i) => poolState(sample(0.6))[i])).toEqual([1, 3, 4, 5]);
    const unshared = await simulateGame({ ...settings, share: false });
    expect(unshared.passed).toBe(false);
    expect(unshared.readings.at(-1)).toMatchObject({ name: "相对 256 词多算", value: 1 });
    expect((await simulateGame({ ...starting(3), share: false })).readings.at(-1)!.value).toBe(0);
    expect(r.readings.at(-1)).toMatchObject({ name: "相对 256 词节省", value: 127 });
  });
  it("计算完成前不能共享，失败回滚、模型隔离、完整前缀身份及最后一次归还", () => {
    const pool = new TeachingBlockPool(4, 2);
    const tokens = [11, 12, 13, 14];
    pool.admit("writer", tokens, "alpha");
    expect(pool.admit("concurrent", tokens, "alpha")!.cached).toBe(0);
    pool.commit("writer");
    const before = pool.snapshot();
    expect(pool.admit("waiting", [...tokens, 15], "alpha")).toBeNull();
    expect(pool.snapshot()).toEqual(before);
    pool.release("concurrent");
    const b = pool.admit("waiting", [...tokens, 15], "alpha")!;
    expect(b.cached).toBe(4);
    expect(pool.free).toBe(1);
    pool.release("writer");
    expect(pool.free).toBe(1);
    expect(pool.snapshot().map((p) => p.refs)).toEqual([1, 1, 1, 0]);
    pool.release("waiting");
    expect(pool.free).toBe(4);
    expect(() => pool.release("waiting")).toThrow();
    expect(pool.admit("next", [...tokens, 15], "beta")!.cached).toBe(0);
    const p = new TeachingBlockPool(6, 2);
    p.admit("a", tokens, "alpha");
    p.commit("a");
    expect(p.admit("b", [0, 12, 13, 14, 15], "alpha")!.cached).toBe(0);
  });
  it("D 预留的阻塞真实地推迟前端末船入场，确认前不能释放 P", async () => {
    for (const docks of [1, 2] as const) {
      const settings = { ...starting(4), docks };
      const r = await simulateGame(settings);
      expect(r.readings.map((x) => x.value)).toEqual(docks === 1 ? [14, 13, 32] : [4, 6, 22]);
      expect(r.passed).toBe(docks === 2);
      const transit = r.trace.filter((t) => t.shipment);
      expect(transit).toHaveLength(3);
      for (const t of transit) expect(t.sourceHeld).toBe(2);
      expect(r.trace.at(-1)!.sourceHeld).toBe(0);
    }
  });
  it("四卡合并时间戳排出的首错与原判卷七项约束共同决定重启", async () => {
    const settings = { ...starting(5), source: 3, cause: "B" as const };
    for (const utilization of [84, 85, 88, 90, 91, 96]) {
      const r = await simulateGame({ ...settings, utilization });
      expect(r.passed).toBe(utilization >= 85 && utilization <= 90);
      expect(r.logs!.find((l) => l.includes(" ERROR "))).toContain("Rank 0");
      expect(replay(r, 0.42).tick.outage).toBe(3);
      expect(replay(r, 1).tick.outage).toBe(r.passed ? undefined : 3);
      expect(r.command).toContain(`--gpu-memory-utilization ${(utilization / 100).toFixed(2)}`);
      expect(r.checks!.every((c) => c.passed)).toBe(r.passed);
    }
    expect((await simulateGame({ ...settings, utilization: 88, source: 0 })).passed).toBe(false);
    expect((await simulateGame({ ...settings, utilization: 88, cause: "A" })).passed).toBe(false);
  });
  it("延迟的回执不能覆盖下一版旋钮", () => {
    const error = { requestVersion: 7, protocol, error: "过期" } as const;
    expect(validReply(error, 8)).toBe(false);
    expect(validReply(error, 7)).toBe(true);
    expect(validReply({ ...error, protocol: 0 as typeof protocol }, 7)).toBe(false);
  });
});
