import { describe, expect, it } from "vitest";
import { align, pageRefs, type Study, type Trial } from "./demonstration";
import {
  actOf,
  bellAt,
  berthAt,
  bottleneckAt,
  buoyX,
  craneAt,
  darkTower,
  districtPhase,
  expertFlow,
  ferryPresent,
  forwardAt,
  framesAt,
  hoistAt,
  intervalMeter,
  microbatchAt,
  pressureAt,
  relayAt,
  relayCount,
  reservoir,
  stageUnits,
} from "./equipment";
import { replay, starting } from "./replay";
import { defaults, latency, measure, ring, SLO_MS, WINDOW_MS } from "./samples";
import { simulateGame } from "./scenarios";

function scene(chapter: number, progress: number, phase = 0): Study {
  return { chapter, act: actOf(chapter), phase, progress };
}
function ab(chapter: number, test: Trial, p: number, side: 0 | 1): Study {
  const branch = align(test, "ms", p)[side];
  return { ...scene(chapter, branch.fraction), branch };
}
describe("投影、追踪窗与实景共用时钟", () => {
  it("同样的 1 GB 同时到岸，100 与 400 GFLOP 的转轮分别在 1、4 ms 停下", () => {
    const at = (t: number) => bottleneckAt(0.03 + t * 0.21);
    for (const t of [0, 0.5, 1, 2, 3, 4, 1]) {
      const { elapsed, transfer, work, ready } = at(t);
      expect(elapsed).toBeCloseTo(t);
      expect(transfer).toBeCloseTo(Math.min(t / 2, 1));
      expect(work[0]).toBeCloseTo(Math.min(t, 1));
      expect(work[1]).toBeCloseTo(t / 4);
      expect(ready).toEqual([t >= 2, t >= 4]);
    }
    expect(bottleneckAt(0)).toEqual(at(0));
    expect(bottleneckAt(1)).toEqual(at(4));
  });
  it("原片先转向再分流，六路只启动两路，权重只作用于回汇", () => {
    expect(expertFlow(0)).toMatchObject({ route: 0, fire: 0, merge: 0 });
    const split = expertFlow(0.44);
    expect(split.route).toBe(1);
    expect(split.fire).toBeCloseTo(0.875);
    expect(split.merge).toBe(0);
    expect(expertFlow(0.73).merge).toBeCloseTo(0.875);
    expect(expertFlow(1)).toMatchObject({ route: 1, fire: 1, merge: 1 });
    expect(expertFlow(0.44)).toEqual(split);
  });
  it("八个区分别同相，秒数回拨可复现", () => {
    expect(Array.from({ length: 40 }, (_, i) => actOf(i + 1)).join("")).toBe(
      "1111222222334444555555666666677777788888",
    );
    for (let i = 1; i <= 8; i++) expect(districtPhase(i, 5.39)).toBeCloseTo(districtPhase(i, 0.19));
  });
  it("水轮下的计时柱只累计已经过去的真实毫秒，回拨和对齐不预报后续词", async () => {
    const panes = (sync: "ms" | "token", p: number) =>
      align("long", sync, p).map((branch) => intervalMeter({ ...scene(20, branch.fraction, 3), branch })!);
    const [left, right] = panes("ms", 121.89 / 239);
    expect(left!.levels[5]).toBe(19);
    expect(left!.done).toBe(7);
    expect(right!.levels[5]).toBeCloseTo(41.89);
    expect(right!.done).toBe(5);
    expect(right!.levels.slice(6)).toEqual([0, 0, 0, 0, 0]);
    expect(panes("token", 6 / 11).map((m) => [m.done, m.levels[5]])).toEqual([
      [6, 19],
      [6, 80],
    ]);
    expect(panes("ms", 0).every((m) => m.levels.every((h) => h === 0))).toBe(true);
    expect(intervalMeter(undefined)).toBeUndefined();
    for (const budget of [64, 256, 352, 1536]) {
      const settings = { ...starting(1), budget },
        r = await simulateGame(settings);
      const at = (p: number) => intervalMeter({ ...scene(20, p, 2), game: { ...replay(r, p), settings } })!;
      expect(at(0).done).toBe(0);
      const final = at(1);
      expect(final.done).toBe(15);
      expect(Math.max(...final.levels)).toBe(r.readings[0]!.value);
      expect(final.levels.reduce((a, b) => a + b, 0) / 15).toBeCloseTo(r.readings[2]!.value, 8);
    }
  });
  it("写头下压时只落在当前待写的位置，回拨不留下上一帧的动作", () => {
    for (const branch of [undefined, 0, 1] as const) {
      for (let n = 0; n <= 512; n++) {
        const progress = n / 512;
        const s = branch === undefined ? undefined : ab(14, "reuse", progress, branch);
        const frame = forwardAt(s, s?.progress ?? progress);
        expect(frame.head).toBeGreaterThanOrEqual(0);
        expect(frame.head).toBeLessThanOrEqual(6);
        if (frame.stroke > 0) {
          expect(frame.head).toBe(frame.written);
          expect(frame.head).toBeGreaterThanOrEqual(frame.keep);
        }
      }
    }
  });
  it("已处理位置不多出末词，流式帧可合并两个词", () => {
    for (const side of [0, 1] as const) {
      const final = ab(14, "reuse", 1, side);
      expect(forwardAt(final, final.progress)).toEqual({
        step: 3,
        work: side ? 1 : 7,
        keep: side ? 6 : 0,
        written: 7,
        head: 6,
        stroke: 0,
      });
      const send = ab(16, "stream", 1, side);
      expect(framesAt(send, send.progress)).toEqual({ arrived: 4, released: 4, frames: side ? 3 : 4 });
    }
    expect(framesAt(undefined, 0.421)).toEqual({ arrived: 2, released: 1, frames: 1 });
    expect([0, 60, 280, 320].map((ms) => bellAt(ms / 320))).toEqual([0, 1, 2, 3]);
    const sample = latency(defaults.request);
    const s: Study = { ...scene(15, 0.75), lesson: { key: "request", sample } };
    expect([0, 200, 320, 440].map((ms) => bellAt(ms / 440, s))).toEqual([0, 1, 2, 3]);
  });
  it("串行流水与双缓冲逐块有依赖，吊车按搬入窗口升降", () => {
    const end = ab(28, "buffer", 1, 1);
    expect(stageUnits(end, 1, true)).toBe(12);
    expect(stageUnits(ab(28, "buffer", 1, 0), 1, false)).toBe(18);
    for (const side of [0, 1] as const) {
      const stride = side === 0 ? 6 : 3;
      for (let i = 0; i < 3; i++) {
        const at = (offset: number) => ab(28, "buffer", (i * stride + offset) / 18, side);
        const t = at(2.4);
        expect(hoistAt(t, t.progress)).toBeCloseTo(1);
        expect(craneAt(at(3), 0, 0, i)).toBeCloseTo(1);
        expect(craneAt(at(3), 0, 1, i)).toBeCloseTo(0);
        expect(craneAt(at(5), 0, 1, i)).toBeCloseTo(1);
        expect(craneAt(at(5), 0, 2, i)).toBeCloseTo(0);
        expect(craneAt(at(6), 0, 2, i)).toBeCloseTo(1);
      }
    }
  });
  it("分段船梯有一拍填充、一拍排空，环形接力恰好两程", () => {
    const at = (p: number) =>
      [0, 1, 2]
        .map((i) => microbatchAt(undefined, p, i))
        .filter((n) => n === 0 || n === 1)
        .sort();
    expect([0, 0.25, 0.5, 0.75].map(at)).toEqual([[0], [0, 1], [0, 1], [1]]);
    for (const ranks of [2, 4, 8]) {
      const sample = ring({ ...defaults.network, ranks });
      const s: Study = { ...scene(30, 1, 2), lesson: { key: "network", sample } };
      expect(relayCount(s)).toBe(ranks);
      expect(relayAt(s, 1)).toBe(sample.rounds);
      expect(relayAt(s, 0)).toBe(ranks - 1);
    }
  });
  it("每根航标显示自己的 TTFT，窗外完成的快首词不亮绿灯", () => {
    for (const rate of [2, 3, 6])
      for (const closed of [false, true])
        for (const limit of [1, 4, 8]) {
          const sample = measure({ ...defaults.benchmark, rate, closed, limit });
          const s: Study = { ...scene(39, 1), lesson: { key: "benchmark", sample } };
          const at = (p: number) => sample.rows.map((_, i) => pressureAt(s, p, i)!);
          for (const p of [0, 0.25, 0.5, 0.75, 1])
            expect(
              at(p)
                .filter((t) => t.completed)
                .map((t) => t.row),
            ).toEqual(sample.rows.filter((r) => r.end <= WINDOW_MS * p));
          expect(at(1).filter((t) => t.state === "met")).toHaveLength(sample.met.length);
          expect(at(1).filter((t) => t.state === "late")).toHaveLength(
            sample.done.filter((r) => r.ttft > SLO_MS).length,
          );
          expect(at(0.5).filter((t) => t.state === "waiting" || t.state === "running")).toHaveLength(
            sample.rows.filter((r) => r.sent <= WINDOW_MS / 2 && r.end > WINDOW_MS / 2).length,
          );
          expect(pressureAt(s, 1, sample.rows.length)).toBeNull();
          expect(at(1).every((t, i) => Math.abs(buoyX(i, t.count)) < 1.18)).toBe(true);
        }
    expect(pressureAt(undefined, 1, 4)).toMatchObject({ ttft: 540, state: "late" });
    expect(pressureAt(undefined, 1, 5)).toMatchObject({ state: "outside" });
  });
  it("前缀页和私有后缀页逐页记账，归还可回放", async () => {
    const settings = { ...starting(3), tokens: 257 as const };
    const result = await simulateGame(settings);
    const counts = (t: number) =>
      [4, 1, 3, 5, 0].map((id) =>
        pageRefs({ ...scene(18, t, 1), game: { ...replay(result, t), settings } }, id),
      );
    expect(counts(0.6)).toEqual([2, 2, 1, 1, 0]);
    expect(counts(0.8)).toEqual([1, 1, 0, 1, 0]);
    expect(counts(0.39)).toEqual([1, 1, 1, 0, 0]);
    expect(replay(result, 0.6).tick.tables).toEqual([
      { owner: "A", pages: [4, 1, 3] },
      { owner: "B", pages: [4, 1, 5] },
    ]);
  });
  it("单码头阻塞时不提前渡船，确认后不再凭空出现第四船", async () => {
    const settings = starting(4);
    const result = await simulateGame(settings);
    for (const step of result.trace) {
      if (!step.shipment) continue;
      const [a, b] = step.shipment;
      const p = ((a + b) * 0.5) / 32;
      const s: Study = { ...scene(35, p), game: { ...replay(result, p), settings } };
      expect(ferryPresent(s)).toBe(true);
      expect(berthAt(s, p)).toBeCloseTo(0.5);
    }
    expect(ferryPresent({ ...scene(35, 1), game: { ...replay(result, 1), settings } })).toBe(false);
  });
  it("外部首错回放与课堂冷启动的显存账相互独立", async () => {
    const settings = { ...starting(5), source: 3, cause: "B" as const, utilization: 88 };
    const result = await simulateGame(settings);
    const at = (p: number): Study => ({ ...scene(40, p, 1), game: { ...replay(result, p), settings } });
    expect([0, 1, 2, 3].filter((i) => darkTower(at(0.42), i))).toEqual([3]);
    expect(darkTower(at(1), 3)).toBe(false);
    expect(reservoir(at(1)).utilization).toBe(0.88);
    expect(reservoir(scene(40, 0.5, 1)).utilization).toBe(0.92);
    expect(reservoir(scene(38, 0.5, 2)).utilization).toBe(0.85);
  });
});
