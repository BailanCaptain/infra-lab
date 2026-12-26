import { expect, it } from "vitest";
import { blockAt, poolState, type Study } from "../../sim/town/demonstration";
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
it("主池分页引线只连接已分配的晶格物理块，未分配块断开", () => {
  const empty = new Uint8Array(16);
  for (let row = 0; row < 4; row++) {
    expect(connectedSocket(row, empty)).toBeUndefined();
  }
  const full = new Uint8Array(16).fill(1);
  const ids = [0, 1, 2, 3].map((row) => connectedSocket(row, full)?.id);
  expect(ids).toEqual([4, 1, 3, 5]);
  const live = Uint8Array.from(blockAt, (id) => (id === 4 || id === 5 ? 1 : 0));
  expect([0, 1, 2, 3].map((row) => connectedSocket(row, live)?.id)).toEqual([4, undefined, undefined, 5]);
});
