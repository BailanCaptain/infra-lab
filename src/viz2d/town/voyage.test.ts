import { expect, it } from "vitest";
import { align, type Study } from "../../sim/town/demonstration";
import { bank, plots, waterLine } from "../../sim/town/park";
import { replay, starting } from "../../sim/town/replay";
import { simulateGame } from "../../sim/town/scenarios";
import { cos, sin } from "../../sim/town/world";
import { cargoAt, davitOffset, ferryLights, passage, pier, type Vessel, vessels } from "./voyage";

it("木筏、快舟、回信舟和渡船全航程的吃水线和尾流都落在同一阶水道内", () => {
  const routes: Record<Vessel, number> = { prefill: 13, decode: 13, stream: 16, ferry: 35 };
  for (const id of Object.keys(routes) as Vessel[]) {
    const plot = plots.find(({ n }) => n === routes[id])!;
    const {
      keel: [length, beam, offset, yaw],
      stern: [sx, sz, angle, , width],
    } = vessels[id];
    for (let i = 0; i <= 128; i++) {
      const p = i / 128;
      const boat = passage(id, undefined, p);
      // The crest of the foam is just 14 mm above the reach.
      expect(Math.abs(boat.y), id).toBeLessThanOrEqual(0.014);
      const check = (dx: number, dz: number) => {
        const x = plot.x + boat.x + dx,
          z = plot.z + boat.z + dz;
        if (bank(x, z) >= 0 || Math.abs(waterLine(x, z) - plot.y) > 0.001)
          throw Error(`${id} @ ${p} leaves its reach (${x}, ${z})`);
      };
      for (let j = 0; j < 24; j++) {
        const u = (Math.cos((j * Math.PI) / 12) * length) / 2,
          v = (Math.sin((j * Math.PI) / 12) * beam) / 2;
        check(u * Math.cos(yaw) + v * Math.sin(yaw), offset - u * Math.sin(yaw) + v * Math.cos(yaw));
      }
      if (id === "ferry")
        for (const point of ferryLights)
          for (const cornerX of [-0.35, 0.35])
            for (const cornerZ of [-0.46, 0.46])
              check(point.x + cornerX, point.z + (boat.y * cos) / sin + cornerZ);
      for (let j = 0; j <= 6; j++) {
        const trail = (boat.wake * j) / 6;
        for (const side of [-1, 1]) {
          const v = side * (width * 0.081 + 0.29 * trail);
          check(
            sx - trail * Math.cos(angle) - v * Math.sin(angle),
            sz - trail * Math.sin(angle) + v * Math.cos(angle),
          );
        }
      }
    }
  }
});
it("切换分发策略或回拨，回信舟在暂存期间泊定，到站收浪，快舟开闸前无空尾流", () => {
  const shot = (p: number, side: 0 | 1) => {
    const branch = align("stream", "ms", p)[side];
    const s = { act: 4, chapter: 16, phase: 3, progress: branch.fraction, branch };
    return passage("stream", s, s.progress);
  };
  const direct = shot(0.45, 0),
    hold = shot(0.45, 1);
  expect(hold.t).toBe(0.25);
  expect(hold.wake).toBe(0);
  expect(direct.t).toBeCloseTo(0.45);
  expect(direct.wake).toBeGreaterThan(0);
  expect(shot(0.68, 1).wake).toBeGreaterThan(0);
  expect(shot(1, 1)).toMatchObject({ t: 1, wake: 0 });
  expect(shot(0.45, 1)).toEqual(hold);
  const start: Study = { act: 4, chapter: 13, phase: 0, progress: 0.31 };
  expect(passage("decode", start, start.progress)).toMatchObject({ visible: false, wake: 0 });
  expect(passage("prefill", start, start.progress).visible).toBe(true);
});
it("靠上码头吊臂才探出，离开后缩回，货灯到达对岸才交接", () => {
  for (const side of [-1, 1]) {
    const docked = davitOffset(side, undefined, side < 0 ? 0 : 1);
    const parked = davitOffset(side, undefined, 0.5);
    expect(Math.abs(docked.x)).toBeLessThan(Math.abs(parked.x));
    expect(docked.length).toBeGreaterThan(parked.length);
    expect(docked.length).toBeLessThan(pier.top);
    expect(davitOffset(side, undefined, side < 0 ? 1 : 0)).toEqual(parked);
    for (let i = 0; i <= 128; i++) {
      const p = i / 128,
        cable = davitOffset(side, undefined, p);
      expect(cable.x * side).toBeGreaterThan(0);
      expect(cable.x * side).toBeLessThan(pier.centre);
      expect(cargoAt(side, undefined, p)).toBe(side === 1 ? p >= 0.85 : p < 0.85);
    }
  }
});
it("渡船尾流只在实际搬运中出现，D 预留阻塞、任务结束及回拨不残留", async () => {
  let holds = 0,
    transits = 0;
  for (const docks of [1, 2] as const) {
    const settings = { ...starting(4), docks };
    const report = await simulateGame(settings);
    const at = (progress: number) => {
      const game = { ...replay(report, progress), settings };
      const study = { act: 7, chapter: 35, phase: 5, progress, game };
      const ship = passage("ferry", study, progress);
      expect(cargoAt(-1, study, progress)).toBe(!!game.tick.sourceHeld);
      expect(cargoAt(1, study, progress)).toBe(!!game.tick.running);
      if (!ship.visible)
        for (const side of [-1, 1]) {
          expect(davitOffset(side, study, progress)).toEqual(davitOffset(side, undefined, 0.5));
        }
      return { ship, game };
    };
    const initial = at(0.4).ship;
    for (let i = 0; i <= 256; i++) {
      const {
        ship,
        game: { tick, now },
      } = at(i / 256);
      if (tick.shipment && now > tick.shipment[0] && now < tick.shipment[1]) {
        expect(ship.wake).toBeGreaterThan(0);
        transits++;
      } else {
        expect(ship.wake).toBe(0);
        if (!tick.shipment && tick.waiting) {
          expect(ship).toMatchObject({ t: 0, visible: true });
          holds++;
        }
      }
    }
    expect(at(0.4).ship).toEqual(initial);
  }
  expect(holds).toBeGreaterThan(0);
  expect(transits).toBeGreaterThan(0);
});
