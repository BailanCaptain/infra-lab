import { describe, expect, it } from "vitest";
import { advance, community, patrol, posts, preparePatrol } from "./community";
import { clearSegment, move, prepareRoutes, route, slide, walker } from "./navigation";
import { beds } from "./trails";
import {
  at,
  bodyMargin,
  bridgeAt,
  bridgeHeight,
  bridgeLane,
  bridgeSurface,
  bridges,
  crossings,
  deck,
  deckTop,
  destinations,
  east,
  eastBrook,
  grove,
  headwater,
  height,
  index,
  landings,
  makeWorld,
  type Point,
  parkLandings,
  pickFloor,
  point,
  projected,
  south,
  spawn,
  supportHeight,
  TILE,
  treads,
  UNIT,
  walkable,
  wet,
} from "./world";

const w = makeWorld();
const cell = (p: Point) => [Math.floor(p.x / TILE), Math.floor(p.y / TILE)] as const;
const visits = [
  spawn,
  point(-2.22, -1.71),
  point(4.45, 5.22),
  point(-4.14, 6.48),
  point(11.8, bridges[1]!.z),
  point(9.82, -3.59),
];
describe("西岸步道", () => {
  it("东溪沿岸可进出工坊，过闸后沿岸去木桥，相邻步道不绕回中央桥", () => {
    for (const [a, b, limit] of [
      [point(7.67, 2.26), landings[19], 12],
      [point(9.81, -3.47), point(11.87, 2.26), 9],
      [point(19.96, 15.84), point(20.26, 5.125), 14],
      [point(-3.85, 3.23), landings[21], 17],
    ] as const) {
      const steps = route(w, a, b);
      let last: Point = a,
        distance = 0;
      for (const p of steps) {
        expect(clearSegment(w, last, p)).toBe(true);
        distance += Math.hypot(p.x - last.x, p.y - last.y) / UNIT;
        last = p;
      }
      expect(last).toEqual(at(...cell(b)));
      expect(distance).toBeLessThan(limit);
    }
  });
  it("林带边缘的树干、落地灌木和标牌绿篱逐格保留净距，踏步不长草", () => {
    for (const [x, z, r, b] of grove.bounds) {
      for (let i = cell(point(x, z))[0] - 2; i <= cell(point(r, b))[0] + 2; i++)
        for (let j = cell(point(x, z))[1] - 2; j <= cell(point(r, b))[1] + 2; j++) {
          if (!walkable(w, i, j)) continue;
          const u = east(at(i, j)),
            v = south(at(i, j));
          if (Math.max(x - u, u - r, z - v, v - b) < bodyMargin - 1e-8)
            throw Error(`树根或灌木边缘侵入步道 ${u},${v}`);
        }
    }
    for (const { x, z, h } of grove.herbs) expect(grove.clearSteps(x, z, h * 0.67, h * 0.43)).toBe(true);
  });
  it("所有嵌草区域均在平台内，走到植被边缘支撑面与板面等高", () => {
    for (const [l, t, r, b] of beds)
      for (const x of [l, (l + r) * 0.5, r])
        for (const z of [t, (t + b) * 0.5, b]) {
          expect(deck(x, z)).toBeTruthy();
          expect(height(x, z)).toBe(deckTop);
          expect(supportHeight(x, z)).toBeCloseTo(deckTop + 0.0015, 8);
        }
  });
  it("桥面仅在中央可走，岸上两翼、端柱和灯座也不得横穿", () => {
    for (const [x, z] of [
      [-13.53, 3.72],
      [-4.53, 2.83],
      [2.7, 5.68],
      [2.7, 6.25],
    ] as const)
      expect(walkable(w, ...cell(point(x, z)))).toBe(false);
    for (const [i, b] of crossings.entries()) {
      const half = b.across ? 0.42 : 0.48;
      const atOffset = (d: number, s: number) => point(b.x + (b.across ? d : s), b.z + (b.across ? s : d));
      for (const sign of [-1, 1]) {
        const p = atOffset(0, half * sign),
          q = atOffset(0, (half + 0.001) * sign);
        expect(bridgeAt(east(p), south(p))).toBe(i);
        expect(bridgeAt(east(q), south(q))).toBe(-1);
        for (let d = -b.span / 2 - 0.32; d < b.span / 2 + 0.32; d += 0.07) {
          const c = at(...cell(atOffset(d, 0)));
          // Test actual grid centres, including land on either side of the abutment.
          for (let n = 0; n <= 9; n++) {
            const v = point(
              east(c) + (b.across ? 0 : sign * n * 0.2),
              south(c) + (b.across ? sign * n * 0.2 : 0),
            );
            const cross = Math.abs(b.across ? south(v) - b.z : east(v) - b.x);
            if (cross <= half || cross > (b.across ? 1.2 : 1.44)) continue;
            if (Math.abs(b.across ? east(v) - b.x : south(v) - b.z) > b.span / 2 + 0.32) continue;
            if (walkable(w, ...cell(v))) throw Error(`Open rail ${i} at ${east(v)},${south(v)}`);
          }
        }
        const traveller = atOffset(0, 0);
        slide(w, traveller, b.across ? 0 : sign * 150, b.across ? sign * 150 : 0);
        expect(Math.abs(b.across ? south(traveller) - b.z : east(traveller) - b.x)).toBeLessThanOrEqual(half);
        expect(clearSegment(w, traveller, traveller)).toBe(true);
      }
    }
  });
  it("所有驻足落点和巡游目标都能直接站稳，拐点线段逐列扫过净空", () => {
    for (const p of [spawn, ...patrol, ...Object.values(destinations)]) {
      expect(clearSegment(w, p, p), JSON.stringify(p)).toBe(true);
      const path = route(w, spawn, p);
      expect(path.at(-1)).toEqual(at(...cell(p)));
      let a = spawn;
      for (const b of path) {
        expect(clearSegment(w, a, b)).toBe(true);
        a = b;
      }
    }
  });
  it("六院全部 30 条有向路线能从地面点选，步行到达且不穿水", () => {
    const courts = Object.values(landings);
    expect(courts).toHaveLength(6);
    for (const from of courts)
      for (const to of courts) {
        if (from === to) continue;
        const hit = pickFloor(w, projected(to));
        expect(hit).toEqual(at(...cell(to)));
        const p = walker(from);
        p.path = route(w, p, hit);
        expect(p.path.at(-1)).toEqual(hit);
        for (const [i, target] of p.path.entries()) {
          expect(clearSegment(w, p.path[i - 1] ?? from, target)).toBe(true);
        }
        for (let j = 0; j < 2400 && p.path.length; j++) {
          move(w, p, 0.03);
          const c = cell(p),
            i = index(...c);
          if (!walkable(w, ...c) || (w.water[i] && !w.bridge[i])) throw Error("踏入障碍或无桥水域");
        }
        expect(p).toMatchObject(hit);
      }
  });
  it("出生点与四十院共用紧凑的路标距离表，跨地图搜索不复用错误路网", () => {
    const network = prepareRoutes(w);
    const { offset, fields } = network;
    const keys = [spawn, ...Object.values(parkLandings)];
    expect(fields).toHaveLength(41);
    expect(fields[0]!.length).toEqual(1 + w.blocked.filter((v) => !v).length);
    for (const [j, p] of keys.entries()) {
      const id = offset[index(...cell(p))]!;
      expect(fields[j]![id]).toBe(0);
      for (const [i, q] of keys.entries()) {
        const reverse = fields[j]![offset[index(...cell(q))]!]!;
        expect(Number.isFinite(fields[i]![id])).toBe(true);
        expect(fields[i]![id]).toBe(reverse);
      }
    }
    const other = makeWorld();
    const [x, y] = cell(landings[18]);
    other.blocked[index(x, y)] = 1;
    expect(prepareRoutes(other).fields).toHaveLength(fields.length - 1);
    expect(route(other, landings[17], landings[18])).toEqual([]);
    expect(route(w, landings[17], landings[18]).at(-1)).toEqual(at(x, y));
    expect(prepareRoutes(w)).toBe(network);
  });
  it("庭院到任意落脚点可双向复用最短路，临时封路后重新避让", () => {
    const world = makeWorld(),
      [x, y] = cell(spawn);
    for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) world.blocked[index(x + i, y + j)] = 0;
    const target = at(x + 5, y);
    world.blocked[index(x + 2, y)] = 1;
    const net = prepareRoutes(world);
    expect(net.paths.get(index(x, y))?.[net.offset[index(x + 5, y)]!]).toBeGreaterThan(0);
    const cached = route(world, spawn, target);
    expect(cached.length).toBeGreaterThan(1);
    const turn = cached[0]!;
    world.blocked[index(...cell(turn))] = 1;
    for (const [from, to] of [
      [spawn, target],
      [target, spawn],
    ] as const) {
      const path = route(world, from, to);
      expect(path.at(-1)).toEqual(at(...cell(to)));
      expect(path).not.toContainEqual(turn);
      for (const [i, p] of path.entries()) expect(clearSegment(world, path[i - 1] ?? from, p)).toBe(true);
    }
  });
  it("堆搜索跨代复用，开阔地只留终点，紧贴障碍的捷径必须绕行", () => {
    const map = makeWorld(),
      out: Point[] = [];
    const a = at(90, 80),
      b = at(111, 87);
    for (let y = 76; y <= 91; y++) for (let x = 86; x <= 114; x++) map.blocked[index(x, y)] = 0;
    expect(route(map, a, b, out)).toBe(out);
    expect(out).toEqual([b]);
    map.blocked[index(101, 83)] = 1;
    for (let n = 0; n < 8; n++) {
      const from = n % 2 ? b : a,
        to = n % 2 ? a : b;
      expect(clearSegment(map, from, to)).toBe(false);
      route(map, from, to, out);
      expect(out.length).toBeGreaterThan(1);
      expect(out.length).toBeLessThan(6);
      expect(out.at(-1)).toEqual(to);
      for (const [i, p] of out.entries()) expect(clearSegment(map, out[i - 1] ?? from, p)).toBe(true);
      expect(route(map, from, at(101, 83), out)).toEqual([]);
    }
    expect(route(map, b, a, out).length).toBeGreaterThan(1);
    const nearby = at(110, 87);
    expect(route(map, b, nearby, out)).toBe(out);
    expect(out).toEqual([nearby]);
    const island = at(107, 80);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) if (i || j) map.blocked[index(107 + i, 80 + j)] = 1;
    expect(route(map, a, island, out)).toBe(out);
    expect(out).toEqual([]);
  });
  it("斜走持续朝向原来的有效轴，反向和拐弯按实际位移更新", () => {
    const p = walker(point(3.5, -1.3));
    move(w, p, 0.015, 1, 0);
    expect(p.face).toBe("right");
    for (const n of [0.95, 1.05, 0.98, 1.02]) {
      move(w, p, 0.012, 1, n);
      expect(p.face).toBe("right");
    }
    move(w, p, 0.01, 0, -1);
    expect(p.face).toBe("up");
    move(w, p, 0.01, -1, -1);
    expect(p.face).toBe("up");
    move(w, p, 0.01, 0, 1);
    expect(p.face).toBe("down");
    move(w, p, 0.01, -1, 0);
    expect(p.face).toBe("left");
    move(w, p, 0.02);
    expect(p.stride).toBe(0);
  });
  it("原有装置、橘猫露台和东岸两两可达，离开桥面不能踩水", () => {
    for (const from of visits)
      for (const to of visits) {
        const path = route(w, from, to);
        expect(path.at(-1)).toEqual(at(...cell(to)));
        for (const p of path) {
          const c = cell(p);
          if (!walkable(w, ...c) || (wet(east(p), south(p)) && !w.bridge[index(...c)]))
            throw Error("离开路网");
        }
      }
  });
  it("全园十七座桥有实体高度，桥洞保留水体，反投影可点击桥面且能直行跨越", () => {
    expect(bridges).toHaveLength(4);
    expect(crossings).toHaveLength(17);
    for (const [i, b] of crossings.entries()) {
      const p = point(b.x, b.z),
        cellId = index(...cell(p));
      expect(w.bridge[cellId]).toBe(i + 1);
      expect(w.water[cellId]).toBe(1);
      expect(height(b.x, b.z)).toBeCloseTo(b.base + b.rise);
      expect(bridgeHeight(b, b.span / 2)).toEqual(b.base);
      if (i >= bridges.length) {
        for (const side of [-1, 1]) {
          const d = side * (b.span / 2 + 0.03);
          const y = height(b.x + (b.across ? d : 0), b.z + (b.across ? 0 : d));
          expect(Math.abs(y - b.base)).toBeLessThan(0.03);
        }
      }
      const end = (d: number) => point(b.x + (b.across ? d : 0), b.z + (b.across ? 0 : d));
      const approach = b.span / 2 + 0.6;
      expect(route(w, end(-approach), end(approach))).toHaveLength(1);
      expect(route(w, end(approach), end(-approach))).toHaveLength(1);
      const hit = pickFloor(w, projected(p));
      expect(Math.hypot(hit.x - p.x, hit.y - p.y)).toBeLessThan(TILE);
    }
  });
  it("桥道的边界只限制身体中心，伸到净空外的靴子仍踩在同一块桥板上", () => {
    for (const b of crossings)
      for (const side of [-1, 1]) {
        const cross = side * (bridgeLane(b) + 0.09);
        const x = b.x + (b.across ? 0 : cross);
        const z = b.z + (b.across ? cross : 0);
        expect(bridgeAt(x, z)).toBe(-1);
        expect(clearSegment(w, point(x, z), point(x, z))).toBe(false);
        expect(supportHeight(x, z, 0.045)).toBeCloseTo(bridgeSurface(b, 0) + 0.0015, 8);
        expect(height(x, z)).toBeCloseTo(bridgeSurface(b, 0), 8);
      }
  });
  it("桥脚采样同时贴合石桥起拱踏面和木桥倾斜板面", () => {
    for (const b of crossings) {
      for (const d of [-b.span / 2, b.span / 2]) {
        const end = point(b.x + (b.across ? d : 0), b.z + (b.across ? 0 : d));
        expect(height(east(end), south(end))).toBeGreaterThanOrEqual(b.base);
      }
      const count = b.across ? 21 : 17,
        step = b.span / count;
      for (const i of [0, 3, 4, count - 4, count - 1]) {
        const u = i * step - b.span / 2,
          m = u + step / 2;
        const angle = Math.atan2(bridgeHeight(b, u + step) - bridgeHeight(b, u), step);
        const riser = !b.across && (i < 4 || i >= count - 4);
        const half = riser ? 0.0375 : b.across ? 0.073 : 0.076;
        const centre = bridgeHeight(b, m) - (riser ? 0.026 : half);
        const d = m - half * Math.sin(angle);
        const feet = height(b.x + (b.across ? d : 0), b.z + (b.across ? 0 : d));
        expect(feet).toBeCloseTo(centre + half * Math.cos(angle), 9);
      }
    }
  });
  it("脚下支撑来自同桥或实体踏板，拱顶与踏步只留 1.5 mm 空隙", () => {
    for (const b of crossings) {
      const stop = (u: number) => point(b.x + (b.across ? u : 0), b.z + (b.across ? 0 : u));
      const a = stop(-b.span / 2 - 0.6),
        end = stop(b.span / 2 + 0.6);
      expect(route(w, a, end)).toHaveLength(1);
      for (let u = -b.span / 2 + 0.25; u <= b.span / 2 - 0.25; u += 0.027) {
        const p = stop(u),
          reach = b.across ? 0.12 : 0.06;
        const ground = supportHeight(east(p), south(p));
        const upper = Math.sign(u) * Math.max(0, Math.abs(u) - reach);
        expect(ground).toBeCloseTo(Math.max(bridgeSurface(b, u), bridgeSurface(b, upper)) + 0.0015, 8);
      }
    }
    for (const t of treads) {
      expect(height(t.x, t.z)).toBeCloseTo(t.y + t.thickness * 0.5, 8);
      expect(supportHeight(t.x, t.z)).toBeGreaterThan(t.y + t.thickness * 0.5);
      expect(supportHeight(t.x, t.z)).toBeLessThanOrEqual(deckTop + 0.0015);
    }
  });
  it("移速按折线真实路程推进，直角转弯也不会漏算相位", () => {
    const p = walker(point(16.5, 3.5));
    p.path = [point(16.6, 3.5), point(16.6, 4.5)];
    move(w, p, 0.1);
    expect(p.stride).toBeCloseTo(8.5, 9);
    expect(east(p)).toBeCloseTo(16.6, 9);
    expect(south(p)).toBeCloseTo(3.57, 9);
  });
  it("木平台与三级台阶按板面取高，同一踏步前后缘等高", () => {
    expect(height(4.38, 5.8)).toBeCloseTo(0.38 + 0.105 / 2, 9);
    for (let i = 0; i < 3; i++)
      for (const offset of [-0.08, 0, 0.1])
        expect(height(4.38, 6.16 + 0.245 * i + offset)).toBeCloseTo(0.368 - 0.055 * i + 0.101 / 2, 9);
  });
  it("东溪从池侧发源，右上草坡可走，两湾沿水道绕行", () => {
    expect(eastBrook.north).toBe(-0.5);
    expect(wet(9.99, -3.2)).toBe(false);
    expect(wet(10.22, -6.19)).toBe(false);
    expect(wet(8.95, 7.77)).toBe(true);
    expect(wet(8.95, 4.31)).toBe(false);
    expect(wet(10.73, 4.31)).toBe(true);
    expect(wet(10.73, 7.77)).toBe(false);
    const crossing = bridges[1]!.z;
    const across = route(w, point(7.68, crossing), point(11.82, crossing));
    const traveller = walker(point(7.68, crossing));
    traveller.path = across;
    let crossed = false;
    for (let i = 0; i < 300 && traveller.path.length; i++) {
      move(w, traveller, 0.01);
      if (w.bridge[index(...cell(traveller))] === 2) crossed = true;
    }
    expect(crossed).toBe(true);
    expect(traveller).toMatchObject(at(...cell(point(11.82, crossing))));
    for (const stream of [headwater, eastBrook]) {
      for (let i = 0; i < 108; i++) {
        const z = -10.7 + 0.2 * i;
        if (z < stream.north || z > stream.south) continue;
        const { x } = stream.section(z);
        const id = index(...cell(point(x, z)));
        expect(w.water[id]).toBe(1);
        if (!w.bridge[id]) expect(w.blocked[id]).toBe(1);
      }
    }
  });
  it("桌椅、铭槽、操控台、林地不可通行", () => {
    for (const p of [point(-6.95, 5.58), point(4, 1.8), point(7.15, 1.4), point(-3.5, -1.91), point(-10, -6)])
      expect(route(w, spawn, p)).toEqual([]);
  });
  it("可沿驳岸滑动且 A* 不穿过对角障碍", () => {
    const p = point(-1, 3.3);
    slide(w, p, 24, -45);
    expect(east(p)).toBeGreaterThan(-0.61);
    expect(south(p)).toBeGreaterThan(3.14);
    const a = walker(spawn);
    a.path = route(w, a, visits[1]!);
    for (let i = 0; i < 2200 && a.path.length; i++) {
      move(w, a, 0.02);
      expect(walkable(w, ...cell(a))).toBe(true);
    }
    expect(a).toMatchObject(at(...cell(visits[1]!)));
    const map = makeWorld(),
      from = point(16.5, 3.5),
      [x, y] = cell(from);
    expect(walkable(map, x + 1, y + 1)).toBe(true);
    map.blocked[index(x + 1, y)] = map.blocked[index(x, y + 1)] = 1;
    expect(route(map, from, at(x + 1, y + 1)).length).toBeGreaterThan(1);
  });
  it("岗位唯一，橘猫露台无人，船闸、莲池、织架及留声机不能穿行", () => {
    expect(posts.map((p) => p.role)).toEqual([
      "maker",
      "scholar",
      "operator",
      "researcher",
      "lockkeeper",
      "patcher",
      "scholar_notes",
    ]);
    expect(posts.some(({ home }) => east(home) < -1.88 && east(home) > -9.2 && south(home) > 4.08)).toBe(
      false,
    );
    for (const p of [
      posts[4].home,
      posts[5].home,
      posts[6].home,
      point(-7.83, 5.57),
      point(-6.57, 5.74),
      point(-5.18, 5.73),
    ])
      expect(route(w, spawn, p)).toEqual([]);
    expect(height(east(posts[5].home), south(posts[5].home))).toBeCloseTo(0.4325, 9);
    expect(east(posts[2].home)).toBeLessThan(-1.47);
    expect(south(posts[3].home)).toBeLessThan(-0.54);
  });
  it("减少动态效果冻结环境，巡游不改变玩家和驻守者", () => {
    const state = community(),
      before = structuredClone(state);
    advance(w, state, 0.1, 0, 0, true);
    expect(state).toEqual(before);
    preparePatrol(w);
    const ids = new Set<number>();
    let reachedPool = false;
    const directions = new Set<string>();
    for (let i = 0; i < 2400; i++) {
      advance(w, state, 0.1, 0, 0);
      const p = state.residents[1]!;
      if (!p.walking) throw Error("巡游途经路点时立正");
      directions.add(p.face);
      const id = w.bridge[index(...cell(p))]!;
      if (east(p) > 0.8 && south(p) < -0.7) reachedPool = true;
      if (!walkable(w, ...cell(p))) throw Error("巡游离开路网");
      if (id) ids.add(id);
    }
    expect(reachedPool).toBe(true);
    expect(ids).toEqual(new Set([1, 2, 3, 4]));
    expect(directions).toEqual(new Set(["up", "left", "down", "right"]));
    expect(state.residents[0]).toEqual(before.residents[0]);
    expect(state.residents.slice(2)).toEqual(before.residents.slice(2));
  });
});
