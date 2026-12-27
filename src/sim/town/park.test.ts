import { describe, expect, it } from "vitest";
import { conduits, markers, sceneryMarkers } from "./markers";
import { clearSegment, route } from "./navigation";
import { attendants, bank, land, lookout, plots, ridges, stops, streamDirection, trees } from "./park";
import { curb, onWharf, plankRise } from "./wharf";
import {
  at,
  cos,
  east,
  height,
  makeWorld,
  meadowHeight,
  type Point,
  parkLandings,
  parkViews,
  pickFloor,
  point,
  projected,
  sin,
  south,
  spawn,
  TILE,
  walkable,
} from "./world";

const world = makeWorld();
const cell = ({ x, y }: Point) => [Math.floor(x / TILE), Math.floor(y / TILE)] as const;
const courts = Object.values(parkLandings);

function checkRoute(from: Point, to: Point) {
  const path = route(world, from, to);
  expect(path.at(-1)).toEqual(at(...cell(to)));
  let last = from;
  for (const p of path) {
    if (!clearSegment(world, last, p)) throw Error(`Blocked segment ${last.x},${last.y} → ${p.x},${p.y}`);
    last = p;
  }
}

describe("四阶溪谷", () => {
  it("分流盘由东面支渠引水，四周留水缝，正门落点留在干岸", () => {
    const p = plots.find((v) => v.n === 10)!;
    expect(bank(...p.landing)).toBeGreaterThan(0.45);
    for (const [x, z] of [
      [9.9, -28.5],
      [8.29, -26.91],
      [p.x - 1.39, p.z],
      [p.x, p.z + 1.39],
    ] as const) {
      expect(bank(x, z)).toBeLessThan(-0.1);
    }
  });
  it("阶梯水槽、重启闸与压测浮标整条落水缝接入水面，步行落点在独立的干岸上", () => {
    for (const p of plots.filter(({ n }) => n === 9 || n === 38 || n === 39)) {
      const half = p.n === 39 ? 1.17 : 0.38;
      for (let x = -half; x <= half; x += 0.02) {
        expect(bank(p.x + x, p.z + p.depth / 2 + 0.084)).toBeLessThan(-0.13);
      }
      expect(bank(...p.landing)).toBeGreaterThan(0.45);
    }
  });
  it("支流追随河床弯向，两路山溪与外海的波向不再被西岸边界截断", () => {
    for (const [x, z, dx, dz] of [
      [-26, 1.55, 1, 0],
      [-33, -33, 1, 0.18],
      [37.26, 17.2, -0.1, 1],
      [-19.66, -17, 0, 1],
      [-5, 39, -0.16, -0.48],
    ] as const) {
      expect(bank(x, z)).toBeLessThan(0);
      const d = streamDirection(x, z, { x: 0, z: 0 });
      expect((d.x * dx + d.z * dz) / (Math.hypot(d.x, d.z) * Math.hypot(dx, dz))).toBeGreaterThan(0.96);
    }
  });
  it("船坞与灯塔栈桥的侧栏、低坎全封闭，木板上可走至两只帆船的缆桩", () => {
    for (const [x, z] of [
      [-4.3, 32.1],
      [-8.1, 35.1],
      [24.7, 37.5],
    ] as const) {
      expect(onWharf(x, z)).toBe(true);
      expect(height(x, z)).toBeCloseTo(land(x, z) + plankRise);
      const p = point(x, z);
      expect(pickFloor(world, projected(p))).toEqual(at(...cell(p)));
      checkRoute(spawn, p);
    }
    for (const [a, b, c, d] of curb) {
      for (let t = 0; t <= 40; t++) {
        const p = point(a + 0.137 + ((c - a - 0.274) * t) / 40, b + 0.137 + ((d - b - 0.274) * t) / 40);
        if (walkable(world, ...cell(p))) throw Error("桩边误放行");
      }
    }
  });
  it("主院与三类路旁节点的 203 个脚点都能反投影到正确地格", () => {
    const landings = courts.concat(markers.map((m) => point(...m.landing)));
    expect(landings).toHaveLength(203);
    for (const p of landings) {
      expect(clearSegment(world, p, p)).toBe(true);
      expect(pickFloor(world, projected(p))).toEqual(at(...cell(p)));
    }
  });
  it("主院驻足画面不堆叠十几根展柱，沿路分布的展台底座必须平整", () => {
    // Count in screen space at 16:9, including a small margin above the
    // site header. A raised bank can otherwise hide a second row of posts.
    const width = 16.65;
    for (let n = 1; n <= 40; n++) {
      const view = parkViews[n]!;
      const signs = markers.filter(
        ({ x, z }) =>
          Math.abs(x - east(view)) < width / 2 &&
          Math.abs(z * sin - (meadowHeight(x, z) + 0.5) * cos - south(view)) < (width * 9) / 32,
      );
      expect(signs.length, `#${n}`).toBeLessThanOrEqual(9);
    }
    for (const { x, z, width: w, depth, key } of markers) {
      for (const a of [-1, 1])
        for (const b of [-1, 1]) {
          const y = meadowHeight(x + a * w * 0.5, z + b * depth * 0.5);
          expect(Math.abs(y - meadowHeight(x, z)), key).toBeLessThan(0.047);
        }
    }
  });
  it("岛上阀座可徒步抵达，沉入地面的铜管沿途不架空或越过岸线", () => {
    const island = markers.filter(({ x, z }) => x > 51 && z > 4);
    expect(island).toHaveLength(10);
    for (const m of island) {
      expect(conduits.some((run) => run.some(([x, z]) => m.x === x && m.z === z))).toBe(true);
      checkRoute(parkLandings[35]!, point(...m.landing));
    }
    for (const run of conduits) {
      const y = land(...run[0]!);
      for (let i = 1; i < run.length; i++) {
        const [x, z] = run[i - 1]!,
          [a, b] = run[i]!;
        for (let j = 0; j <= 24; j++) {
          const u = x + ((a - x) * j) / 24,
            v = z + ((b - z) * j) / 24;
          expect(bank(u, v)).toBeGreaterThan(0.22);
          expect(land(u, v)).toBeCloseTo(y, 5);
        }
      }
    }
  });
  it("全园 1,560 条有向主线和 163 条支线逐段净空", () => {
    expect(courts).toHaveLength(40);
    for (const a of courts) for (const b of courts) if (a !== b) checkRoute(a, b);
    expect(markers).toHaveLength(163);
    expect(sceneryMarkers).toHaveLength(162);
    expect(markers.find((m) => m.key === "A1")?.index).toBe(160);
    expect(markers.find((m) => m.key === "A2")?.index).toBe(161);
    expect(markers.at(-1)?.key).toBe("M116");
    for (const marker of markers) checkRoute(spawn, point(...marker.landing));
  });
  it("新增坡地上的岩架、树干、装置、灯塔、工匠和导览标记有实体边界", () => {
    const centres = [
      ...trees,
      ...ridges,
      ...plots,
      ...markers.filter((m) => m.kind === "archive_board"),
      ...stops,
      ...attendants.map(([, , , x, z]) => ({ x, z })),
      ...lookout.map(([x, z]) => ({ x, z })),
    ];
    expect(centres.filter(({ x, z }) => walkable(world, ...cell(point(x, z))))).toEqual([]);
  });
});
