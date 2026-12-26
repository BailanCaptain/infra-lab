import { expect, it } from "vitest";
import { blockAt, iterationTime, mechanismTime, poolState, type Study } from "../../sim/town/demonstration";
import { replay, starting } from "../../sim/town/replay";
import { simulateGame } from "../../sim/town/scenarios";
import { islands, lotus, lotusStream, wet } from "../../sim/town/world";
import {
  boat,
  connectedSocket,
  inlet,
  lockClock,
  outlet,
  prefixPath,
  stampCycle,
  stampPhase,
} from "./mechanisms";

it("两条前缀航迹沿岛岸与外岸的中线通过，晶块外缘全程在水面内，只汇合一次", () => {
  const hit = (1 - stampCycle.offset) * stampCycle.period;
  expect(stampPhase(hit)).toBeCloseTo(0);
  for (const side of [-1, 1]) {
    const meet = prefixPath(side, 0);
    expect([meet.x, meet.z]).toEqual([lotus.x, lotus.z]);
    let deviation = 0;
    for (let i = 1; i < 4096; i++) {
      const { x, z } = prefixPath(side, i / 4096);
      const bank = lotusStream.section(z);
      const island = islands.find((s) => z >= s.north && z <= s.south)?.section(z);
      if (island) {
        const edges = side < 0 ? bank.left + island.left : bank.right + island.right;
        deviation = Math.max(deviation, Math.abs(x - edges / 2));
      }
      // The swept disc encloses every corner, even while leaving the water.
      for (let j = 0; j < 16; j++) {
        const angle = (j * Math.PI) / 8;
        if (!wet(x + Math.cos(angle) * 0.145, z + Math.sin(angle) * 0.145))
          throw Error(`前缀晶块离开水域 ${side} @ ${x},${z}`);
      }
    }
    expect(deviation).toBeLessThan(1e-10);
  }
});

it("两道木筏分别越过下闸时各推进一格钟针", () => {
  const start = lockClock(0).tick;
  let count = 0;
  for (let n = 1; n <= 1200; n++) {
    const t = n / 100;
    for (const lane of [0, 1])
      for (const slot of [0, 1, 2])
        if (boat(lane, slot, t - 0.01).z < outlet && boat(lane, slot, t).z >= outlet) count++;
    expect(lockClock(t).tick - start).toBe(count);
  }
  expect(count).toBeGreaterThan(7);
});

it("B 退闸、块表归还、D 准入共用边界，右侧 C 仍在解码", () => {
  const sample = (progress: number): Study => ({ act: 5, chapter: 17, phase: 2, progress });
  const at = (p: number, lane: number, slot: number) => boat(lane, slot, 0, sample(p));
  const [b, d, c] = [at(0.37, 0, 1), at(0.61, 0, 0), at(0.61, 1, 1)];
  expect([b.id, d.id, c.id]).toEqual(["B", "D", "C"]);
  expect(b.z).toBeCloseTo(outlet);
  expect(d.z).toBeCloseTo(inlet);
  expect(c.z).toBeGreaterThan(at(0.37, 1, 1).z);
  expect([0.36, 0.37, 0.6, 0.61].map((p) => poolState(sample(p))[10])).toEqual([1, 0, 0, 1]);
  for (let i = 0; i <= 100; i++) {
    const p = i / 100;
    for (const lane of [0, 1]) {
      const a = at(p, lane, 0),
        b = at(p, lane, 1);
      expect(b.z - a.z).toBeGreaterThan(0.67 + (0.353 * (a.cargo + b.cargo)) / 2);
      expect(at(p, lane, 2).present).toBe(false);
    }
  }
});
it("按模拟器的每步行数推筏，长输入影响 A 的推进速度，回拨复原船位和节拍钟", async () => {
  const distances: number[] = [];
  for (const budget of [256, 1536]) {
    const settings = { ...starting(1), budget };
    const result = await simulateGame(settings);
    const sample = (ms: number): Study => {
      const progress = ms / result.trace.at(-1)!.end;
      return { chapter: 17, act: 5, phase: 2, progress, game: { ...replay(result, progress), settings } };
    };
    const at = (ms: number) => boat(0, 0, 0, sample(ms)).z;
    const before = sample(4 - 1e-5);
    expect(before.game!.tick.iteration!.jobs[1]).toMatchObject({ phase: "pending", computed: 0, rows: 0 });
    expect(boat(1, 0, 0, before).present).toBe(false);
    const arrived = boat(1, 0, 0, sample(4));
    expect(arrived).toMatchObject({ id: "B", present: true });
    expect(arrived.z).toBeLessThan(inlet);
    expect(boat(1, 0, 0, sample(result.trace.at(-1)!.end)).z).toBeGreaterThan(outlet);
    const start = at(4);
    for (const [i, t] of result.trace.entries()) {
      const { jobs, start } = t.iteration!;
      expect(jobs.reduce((n, j) => n + j.rows, 0)).toEqual(t.rows);
      expect(t.end - start).toEqual(2 + t.rows! / 32);
      const s = sample((t.end + start) / 2);
      expect(iterationTime(s)).toBeCloseTo(i + 0.5);
      expect(lockClock(mechanismTime(s), s).tick).toBe(i);
      for (const lane of [0, 1]) expect(boat(lane, 1, 0, s).present).toBe(false);
    }
    expect(at(4)).toBe(start);
    distances.push(at(30) - start);
    expect(at(4 - 1e-5)).toBeCloseTo(start, 4);
  }
  expect(distances[0]).toBeGreaterThan(distances[1]!);
});

it("两路引线跟随第八和第九逻辑页，重算和回拨都不能把外接页挪回主池", async () => {
  for (const extra of [0, 1, 2] as const) {
    const settings = { ...starting(2), extra };
    const report = await simulateGame(settings);
    const wires = (ms: number) => {
      const progress = ms / report.trace.at(-1)!.end;
      const study: Study = {
        act: 5,
        chapter: 19,
        progress,
        phase: 0,
        game: { ...replay(report, progress), settings },
      };
      const pool = poolState(study);
      const live = Uint8Array.from(blockAt, (i) => pool[i]!);
      return [0, 1, 2, 3].map((row) => connectedSocket(row, live, study)?.id);
    };
    expect(wires(56)).toEqual([undefined, 7, undefined, 15]);
    const during = extra === 2 ? [16, 7, 17, 15] : [extra === 1 ? 16 : 8, 7, undefined, undefined];
    expect(wires(67)).toEqual(during);
    if (extra < 2) expect(wires(74).slice(0, 2)).toEqual([undefined, undefined]);
    expect(wires(67)).toEqual(during);
  }
});
