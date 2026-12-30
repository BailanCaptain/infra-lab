import { describe, expect, it } from "vitest";
import { preparePatrol } from "./community";
import { districtAt } from "./districts";
import { enclaveForAct } from "./enclaves";
import {
  creekStones,
  groveTrees,
  ledges,
  rockBounds,
  shelves,
  storybookLandmarkFootprints,
} from "./fixtures";
import { route } from "./navigation";
import {
  bank,
  inner,
  nearBridge,
  nearPlot,
  pathDistance,
  pavingDistance,
  plots,
  ridges,
  trees,
  waterLine,
} from "./park";
import { GUILD_PAVILIONS, VILLAGE_FENCE_RUNS } from "./pavilions";
import { SIGNPOSTS } from "./signposts";
import {
  auditEnvelopeClearance,
  auditStorybookSightlines,
  MOORED_TOUR_BOATS,
  STORYBOOK_BUTTERFLIES,
  STORYBOOK_COVE_LILIES,
  STORYBOOK_LANDMARKS,
  VALLEY_ANGLER_SPOTS,
  VALLEY_FISH_SCHOOLS,
  VALLEY_VEGETABLE_GARDENS,
  VALLEY_WATERFOWL,
} from "./storybookWorld";
import { FERRY_ROUTES, sampleFerrySpline, WAYPOINTS } from "./waypoints";
import { dinghies, quays } from "./wharf";
import {
  bridgeFootprint,
  cos,
  crossings,
  deck,
  east,
  grove,
  headwater,
  makeWorld,
  meadowHeight,
  parkLandings,
  point,
  rimStones,
  sin,
  south,
  spawn,
  supportHeight,
  TILE,
  walkable,
  wet,
} from "./world";

const sharedWorld = makeWorld();

describe("真 3D HD-2D 八幕建筑群与全包络几何净空硬门禁 (storybookWorld)", () => {
  it("去重优选 22 处开阔草坪地标，覆盖全部 8 大幕与全部 14 种建筑/奇观且同幕零重复", () => {
    expect(STORYBOOK_LANDMARKS.length).toBeGreaterThanOrEqual(20);
    expect(STORYBOOK_LANDMARKS.length).toBeLessThanOrEqual(26);
    expect(STORYBOOK_LANDMARKS.some((l) => l.id === "sb-a5-cafe-west")).toBe(false);

    const acts = new Set(STORYBOOK_LANDMARKS.map((l) => l.act));
    expect([...acts].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    const kinds = new Set(STORYBOOK_LANDMARKS.map((l) => l.kind));
    expect(kinds.size).toBe(14);

    // Zero duplicate landmark kind within the same Act
    const actKindPairs = new Set<string>();
    for (const lm of STORYBOOK_LANDMARKS) {
      expect(districtAt(lm.x, lm.z), lm.id).toBe(lm.act);
      const key = `${lm.act}:${lm.kind}`;
      expect(actKindPairs.has(key), `duplicate ${key}`).toBe(false);
      actKindPairs.add(key);
    }
  });

  it("全包络 9 点+边线硬门禁：水岸>=1.15m、山石净距、坡度<=0.38m、楼梯/桥/露台/院落>=0.95m、0 视线遮挡", () => {
    for (const lm of STORYBOOK_LANDMARKS) {
      const res = auditEnvelopeClearance({
        id: lm.id,
        x: lm.x,
        z: lm.z,
        w: lm.footprintW,
        d: lm.footprintD,
        projectedH: lm.projectedH,
      });
      expect(res.violations, `${lm.id} (${lm.x}, ${lm.z})`).toEqual([]);
      expect(res.slope, `${lm.id} slope`).toBeLessThanOrEqual(0.38);
    }
    expect(auditStorybookSightlines()).toEqual({
      npcOcclusions: 0,
      plotOcclusions: 0,
      wetOrBridgeViolations: 0,
    });
  });

  it("全园建筑/藏书亭/路牌/渡口两两互不重叠，且不阻断巡逻环与全部 40 院寻路", () => {
    const all = [
      ...STORYBOOK_LANDMARKS.map((l) => ({ id: l.id, x: l.x, z: l.z, w: l.footprintW, d: l.footprintD })),
      ...GUILD_PAVILIONS.map((p) => ({ id: p.id, x: p.x, z: p.z, w: p.width, d: p.depth })),
      ...SIGNPOSTS.map((s) => ({ id: s.id, x: s.x, z: s.z, w: 0.6, d: 0.6 })),
      ...WAYPOINTS.map((w) => ({ id: w.id, x: w.x, z: w.z, w: 1.0, d: 1.0 })),
    ];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i]!;
        const b = all[j]!;
        const dx = Math.max(0, a.x - a.w / 2 - (b.x + b.w / 2), b.x - b.w / 2 - (a.x + a.w / 2));
        const dz = Math.max(0, a.z - a.d / 2 - (b.z + b.d / 2), b.z - b.d / 2 - (a.z + a.d / 2));
        expect(Math.hypot(dx, dz), `${a.id} vs ${b.id}`).toBeGreaterThanOrEqual(0.5);
      }
    }

    // Prevent roof merging between large buildings (>= 4m wide) and front-back occlusion behind Guild Pavilions.
    const largeBuildings = STORYBOOK_LANDMARKS.filter((l) => l.footprintW >= 4.0);
    for (let i = 0; i < largeBuildings.length; i++) {
      for (let j = i + 1; j < largeBuildings.length; j++) {
        const a = largeBuildings[i]!;
        const b = largeBuildings[j]!;
        expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.id} vs ${b.id} roof spacing`).toBeGreaterThanOrEqual(
          9.0,
        );
      }
    }
    for (const lm of STORYBOOK_LANDMARKS) {
      for (const pav of GUILD_PAVILIONS) {
        const behindPavilion = Math.abs(lm.x - pav.x) < 3.0 && pav.z - lm.z > 0 && pav.z - lm.z < 5.0;
        expect(behindPavilion, `${lm.id} occluded behind ${pav.id}`).toBe(false);
        // 53-deg orthographic front/back anti-occlusion gate: same-column landmarks must stay >= 4.8m in Z
        if (Math.abs(lm.x - pav.x) < 2.8) {
          expect(
            Math.abs(lm.z - pav.z),
            `${lm.id} 53-deg column clearance vs ${pav.id}`,
          ).toBeGreaterThanOrEqual(4.8);
        }
      }
      if (!inner(lm.x, lm.z) && lm.kind !== "alpine_pine" && lm.kind !== "bamboo_lantern") {
        expect(pavingDistance(lm.x, lm.z), `${lm.id} native terrain bluestone pad`).toBeLessThan(0);
      }
    }

    expect(preparePatrol(sharedWorld).length).toBeGreaterThan(20);
    for (let ch = 1; ch <= 40; ch++) {
      expect(route(sharedWorld, spawn, parkLandings[ch]!).length, `route to #${ch}`).toBeGreaterThan(0);
    }
  });

  it("全部地标与菜畦均接入实体物理碰撞，且五组世外桃源生态与烟火数据全部通过水陆地形门禁", () => {
    expect(storybookLandmarkFootprints).toHaveLength(
      STORYBOOK_LANDMARKS.length + VALLEY_VEGETABLE_GARDENS.length,
    );
    for (const lm of STORYBOOK_LANDMARKS) {
      const center = point(lm.x, lm.z);
      expect(
        walkable(sharedWorld, Math.floor(center.x / TILE), Math.floor(center.y / TILE)),
        `${lm.id} solid barrier`,
      ).toBe(false);
    }
    for (const g of VALLEY_VEGETABLE_GARDENS) {
      const center = point(g.x, g.z);
      expect(
        walkable(sharedWorld, Math.floor(center.x / TILE), Math.floor(center.y / TILE)),
        `${g.id} solid barrier`,
      ).toBe(false);
    }

    // Act 1 carpenter forge bench must stay >= 4.5m clear of #01 spawn landing
    const bench = STORYBOOK_LANDMARKS.find((l) => l.id === "sb-a1-bench")!;
    expect(
      Math.hypot(bench.x - east(parkLandings[1]!), bench.z - south(parkLandings[1]!)),
    ).toBeGreaterThanOrEqual(4.5);

    // 1. Vegetable Gardens: sunny dry meadow, pathDistance > 1.8m, >= 2.2m from all tree trunks, >= 1.25m from fences (incl. farmer)
    const segDist = (px: number, pz: number, x1: number, z1: number, x2: number, z2: number) => {
      const vx = x2 - x1;
      const vz = z2 - z1;
      const l2 = vx * vx + vz * vz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - x1) * vx + (pz - z1) * vz) / l2)) : 0;
      return Math.hypot(px - (x1 + t * vx), pz - (z1 + t * vz));
    };
    const allTrunks = [
      ...trees.map((t) => ({ x: t.x, z: t.z })),
      ...groveTrees.map(([x, z]) => ({ x, z })),
      ...grove.trunks.map((t) => ({ x: t.x, z: t.z })),
    ];
    expect(VALLEY_VEGETABLE_GARDENS).toHaveLength(8);
    expect(new Set(VALLEY_VEGETABLE_GARDENS.map((g) => g.act)).size).toBe(8);
    for (const g of VALLEY_VEGETABLE_GARDENS) {
      expect(g.yaw, `${g.id} aligned yaw=0 (P2-05)`).toBe(0);
      expect(districtAt(g.x, g.z), g.id).toBe(g.act);
      expect(wet(g.x, g.z), `${g.id} dry`).toBe(false);
      expect(pathDistance(g.x, g.z), `${g.id} path clear`).toBeGreaterThan(1.8);
      expect(nearPlot(g.x, g.z, 1.2), `${g.id} plot clear`).toBe(false);
      const env = auditEnvelopeClearance({
        id: g.id,
        x: g.x,
        z: g.z,
        w: g.w,
        d: g.d,
        projectedH: 0.9,
      });
      expect(env.violations, `${g.id} envelope`).toEqual([]);
      expect(
        Math.abs(g.x - enclaveForAct(g.act).center[0]),
        `${g.id} within standard stroll viewport |dx|<=10.5m`,
      ).toBeLessThanOrEqual(10.5);
      const e = enclaveForAct(g.act);
      const gProjDy =
        g.z * sin - meadowHeight(g.x, g.z) * cos - (e.center[1] * sin - (e.elevation + 0.72) * cos);
      expect(Math.abs(gProjDy), `${g.id} within 1920x1080 stroll projected |dy|<=6.6m`).toBeLessThanOrEqual(
        6.6,
      );
      for (const pav of GUILD_PAVILIONS) {
        expect(Math.hypot(g.x - pav.x, g.z - pav.z), `${g.id} vs ${pav.id}`).toBeGreaterThan(3.0);
      }
      for (const tr of allTrunks) {
        expect(Math.hypot(g.x - tr.x, g.z - tr.z), `${g.id} sunny tree gap`).toBeGreaterThanOrEqual(2.2);
      }
      for (const run of VILLAGE_FENCE_RUNS) {
        expect(
          segDist(g.x, g.z, run.from[0], run.from[1], run.to[0], run.to[1]),
          `${g.id} center vs ${run.id}`,
        ).toBeGreaterThanOrEqual(1.25);
        expect(
          segDist(g.x + 1.3, g.z, run.from[0], run.from[1], run.to[0], run.to[1]),
          `${g.id} farmer vs ${run.id}`,
        ).toBeGreaterThanOrEqual(1.25);
      }
    }

    // 2. Angler Spots: dry shore seat >= 0.55m inland, horizontal rod |wx-bx| >= 1.45, >= 2.2m from ALL crossings
    const minCrossingGap = (x: number, z: number) => {
      let best = Infinity;
      for (const b of crossings) {
        const hx = (b.across ? b.span : b.width) / 2;
        const hz = (b.across ? b.width : b.span) / 2;
        best = Math.min(
          best,
          Math.hypot(Math.max(0, Math.abs(x - b.x) - hx), Math.max(0, Math.abs(z - b.z) - hz)),
        );
      }
      return best;
    };
    const distToWet = (x: number, z: number) => {
      let best = Infinity;
      for (let dx = -1.0; dx <= 1.0; dx += 0.1) {
        for (let dz = -1.0; dz <= 1.0; dz += 0.1) {
          if (wet(x + dx, z + dz)) best = Math.min(best, Math.hypot(dx, dz));
        }
      }
      return best;
    };
    expect(VALLEY_ANGLER_SPOTS).toHaveLength(6);
    for (const a of VALLEY_ANGLER_SPOTS) {
      expect(
        Math.abs(a.bankX - enclaveForAct(a.act).center[0]),
        `${a.id} within standard stroll viewport |dx|<=10.5m`,
      ).toBeLessThanOrEqual(10.5);
      const ae = enclaveForAct(a.act);
      const aProjDy =
        a.bankZ * sin -
        meadowHeight(a.bankX, a.bankZ) * cos -
        (ae.center[1] * sin - (ae.elevation + 0.72) * cos);
      expect(Math.abs(aProjDy), `${a.id} within 1920x1080 stroll projected |dy|<=6.6m`).toBeLessThanOrEqual(
        6.6,
      );
      expect(wet(a.bankX, a.bankZ), `${a.id} bank dry`).toBe(false);
      expect(distToWet(a.bankX, a.bankZ), `${a.id} bank >= 0.55m inland`).toBeGreaterThanOrEqual(0.55);
      expect(Math.abs(a.waterX - a.bankX), `${a.id} horizontal rod reach`).toBeGreaterThanOrEqual(1.45);
      const castDist = Math.hypot(a.waterX - a.bankX, a.waterZ - a.bankZ);
      expect(castDist, `${a.id} cast distance`).toBeGreaterThanOrEqual(2.0);
      expect(castDist, `${a.id} cast distance`).toBeLessThanOrEqual(3.2);
      for (const frac of [0.35, 0.55, 0.8, 1.0]) {
        const px = a.bankX + (a.waterX - a.bankX) * frac;
        const pz = a.bankZ + (a.waterZ - a.bankZ) * frac;
        expect(wet(px, pz), `${a.id} wet@${frac}`).toBe(true);
      }
      expect(nearBridge(a.waterX, a.waterZ, 1.2), `${a.id} clear of outer bridge`).toBe(false);
      expect(minCrossingGap(a.waterX, a.waterZ), `${a.id} clear of all crossings`).toBeGreaterThanOrEqual(
        2.2,
      );
      for (const wp of WAYPOINTS) {
        const pierMidX = (wp.x + wp.mooringX) * 0.5;
        const pierMidZ = (wp.z + wp.mooringZ) * 0.5;
        const angMidX = (a.bankX + a.waterX) * 0.5;
        const angMidZ = (a.bankZ + a.waterZ) * 0.5;
        expect(
          Math.hypot(angMidX - pierMidX, angMidZ - pierMidZ),
          `${a.id} clear of ferry pier ${wp.id}`,
        ).toBeGreaterThanOrEqual(2.6);
      }
    }

    // Collect all river/shore rock footprints (creekStones, shelves, ledges, ridges, rimStones)
    const waterRocks: [number, number, number, number][] = [];
    let rockIdx = 0;
    for (const [rx, rz, rw, rd] of creekStones) waterRocks.push([...rockBounds(rockIdx++, rx, rz, rw, rd)]);
    for (const [rz, side, rw, rd] of shelves) {
      const s = headwater.section(rz);
      waterRocks.push([...rockBounds(rockIdx++, s.x + side * (s.r + rw * 0.357), rz, rw, rd)]);
    }
    for (const [rx, rz, rw, rd] of ledges) waterRocks.push([...rockBounds(rockIdx++, rx, rz, rw, rd)]);
    for (const r of ridges) waterRocks.push([r.x - r.w / 2, r.z - r.d / 2, r.x + r.w / 2, r.z + r.d / 2]);
    for (const r of rimStones) waterRocks.push([r.x - r.w / 2, r.z - r.d / 2, r.x + r.w / 2, r.z + r.d / 2]);
    const minRockGap = (x: number, z: number) => {
      let best = Infinity;
      for (const b of waterRocks) {
        best = Math.min(best, Math.hypot(Math.max(0, b[0] - x, x - b[2]), Math.max(0, b[1] - z, z - b[3])));
      }
      return best;
    };

    // 3. Fish Schools (14..16) & Waterfowl (6..8): 16-pt perimeter bank <= -0.36 & >= 0.48m clear of all rocks
    expect(VALLEY_FISH_SCHOOLS.length).toBeGreaterThanOrEqual(14);
    expect(VALLEY_FISH_SCHOOLS.length).toBeLessThanOrEqual(16);
    for (const f of VALLEY_FISH_SCHOOLS) {
      const fe = enclaveForAct(f.act);
      expect(
        Math.abs(f.x - fe.center[0]),
        `${f.id} within standard stroll viewport |dx|<=10.5m`,
      ).toBeLessThanOrEqual(10.5);
      const fProjDy =
        f.z * sin - supportHeight(f.x, f.z) * cos - (fe.center[1] * sin - (fe.elevation + 0.72) * cos);
      expect(Math.abs(fProjDy), `${f.id} within 1920x1080 stroll projected |dy|<=6.6m`).toBeLessThanOrEqual(
        6.6,
      );
      expect(wet(f.x, f.z), `${f.id} center wet`).toBe(true);
      expect(bridgeFootprint(f.x, f.z), `${f.id} center clear of bridge deck`).toBe(false);
      expect(
        minCrossingGap(f.x, f.z),
        `${f.id} center >= 2.2m from all bridge rectangle edges`,
      ).toBeGreaterThanOrEqual(2.2);
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2;
        const fx = f.x + Math.cos(ang) * f.rx;
        const fz = f.z + Math.sin(ang) * f.rz;
        expect(wet(fx, fz), `${f.id} pt#${i} wet`).toBe(true);
        expect(bridgeFootprint(fx, fz), `${f.id} pt#${i} clear of bridge deck`).toBe(false);
        expect(
          minCrossingGap(fx, fz),
          `${f.id} pt#${i} >= 2.2m from all bridge rectangle edges`,
        ).toBeGreaterThanOrEqual(2.2);
        if (!inner(fx, fz)) {
          expect(bank(fx, fz), `${f.id} pt#${i} deep channel`).toBeLessThanOrEqual(-0.36);
        }
        expect(minRockGap(fx, fz), `${f.id} pt#${i} rock gap`).toBeGreaterThanOrEqual(0.48);
      }
    }

    expect(VALLEY_WATERFOWL.length).toBeGreaterThanOrEqual(6);
    expect(VALLEY_WATERFOWL.length).toBeLessThanOrEqual(8);
    for (const d of VALLEY_WATERFOWL) {
      const de = enclaveForAct(d.act);
      expect(
        Math.abs(d.x - de.center[0]),
        `${d.id} within standard stroll viewport |dx|<=10.5m`,
      ).toBeLessThanOrEqual(10.5);
      const dProjDy =
        d.z * sin - supportHeight(d.x, d.z) * cos - (de.center[1] * sin - (de.elevation + 0.72) * cos);
      expect(Math.abs(dProjDy), `${d.id} within 1920x1080 stroll projected |dy|<=6.6m`).toBeLessThanOrEqual(
        6.6,
      );
      for (const [ox, oz] of [
        [0, 0],
        [d.rx, 0],
        [-d.rx, 0],
        [0, d.rz],
        [0, -d.rz],
      ] as const) {
        expect(wet(d.x + ox, d.z + oz), `${d.id} (${ox},${oz}) wet`).toBe(true);
      }
    }

    // 4. Moored Tour Boats: all 9 piers covered, 9 rotated hull points bank <= -0.52 & rock >= 0.55m, ferry clear >= 1.8m
    expect(MOORED_TOUR_BOATS).toHaveLength(WAYPOINTS.length);
    expect(new Set(MOORED_TOUR_BOATS.map((b) => b.pierId)).size).toBe(WAYPOINTS.length);
    for (const boat of MOORED_TOUR_BOATS) {
      expect(["horizontal", "diagonal"]).toContain(boat.spriteOrientation);
      const bc = Math.cos(boat.yaw);
      const bs = Math.sin(boat.yaw);
      for (const lu of [-1.05, 0, 1.05]) {
        for (const lv of [-0.45, 0, 0.45]) {
          const px = boat.x + lu * bc - lv * bs;
          const pz = boat.z + lu * bs + lv * bc;
          expect(wet(px, pz), `${boat.id} rot(${lu},${lv}) wet`).toBe(true);
          expect(deck(px, pz), `${boat.id} rot(${lu},${lv}) off-deck`).toBe(0);
          if (!inner(px, pz)) {
            expect(bank(px, pz), `${boat.id} rot(${lu},${lv}) deep water`).toBeLessThanOrEqual(-0.52);
          }
          expect(minRockGap(px, pz), `${boat.id} rot(${lu},${lv}) rock gap`).toBeGreaterThanOrEqual(0.55);
          expect(
            minCrossingGap(px, pz),
            `${boat.id} rot(${lu},${lv}) clear of all 17 bridges (incl. inner footbridges)`,
          ).toBeGreaterThanOrEqual(0.5);
        }
      }
      for (const [ox, oz] of [
        [0, 0],
        [-1.1, -0.55],
        [1.1, -0.55],
        [-1.1, 0.55],
        [1.1, 0.55],
      ] as const) {
        expect(wet(boat.x + ox, boat.z + oz), `${boat.id} hull (${ox},${oz}) wet`).toBe(true);
        expect(deck(boat.x + ox, boat.z + oz), `${boat.id} hull (${ox},${oz}) off-deck`).toBe(0);
      }
      for (const r of FERRY_ROUTES) {
        if (r.from === boat.pierId || r.to === boat.pierId) continue;
        for (let k = 0; k <= 120; k++) {
          const p = sampleFerrySpline(r.knots, k / 120);
          expect(
            Math.hypot(p.x - boat.x, p.z - boat.z),
            `route ${r.id} vs ${boat.id}`,
          ).toBeGreaterThanOrEqual(1.8);
        }
      }
      expect(nearBridge(boat.x, boat.z, 1.4), `${boat.id} clear of outer bridge`).toBe(false);
      expect(
        minCrossingGap(boat.x, boat.z),
        `${boat.id} center >= 1.35m clear of all 17 bridges (incl. inner Bridge #17)`,
      ).toBeGreaterThanOrEqual(1.35);
      for (const q of quays) {
        const dx = Math.max(0, boat.x - 1.3 - q[2], q[0] - (boat.x + 1.3));
        const dz = Math.max(0, boat.z - 0.6 - q[3], q[1] - (boat.z + 0.6));
        expect(Math.hypot(dx, dz), `${boat.id} AABB gap vs quay`).toBeGreaterThanOrEqual(0.65);
      }
      for (const dg of dinghies) {
        expect(Math.hypot(boat.x - dg.x, boat.z - dg.z), `${boat.id} clear of dinghy`).toBeGreaterThanOrEqual(
          2.8,
        );
      }
      for (const pl of plots) {
        expect(
          Math.hypot(boat.x - pl.x, boat.z - pl.z),
          `${boat.id} clear of plot#${pl.n}`,
        ).toBeGreaterThanOrEqual(2.7);
      }
      for (const wp of WAYPOINTS) {
        const jx = (wp.x + wp.mooringX) * 0.5;
        const jz = (wp.z + wp.mooringZ) * 0.5;
        const dx = Math.max(0, Math.abs(boat.x - jx) - (1.3 + 1.5));
        const dz = Math.max(0, Math.abs(boat.z - jz) - (0.6 + 0.9));
        expect(Math.hypot(dx, dz), `${boat.id} AABB gap vs ${wp.id} jetty`).toBeGreaterThanOrEqual(0.45);
      }
      const pier = WAYPOINTS.find((w) => w.id === boat.pierId)!;
      expect(boat.act).toBe(pier.act);
      const pt = pier.landing;
      expect(
        walkable(sharedWorld, Math.floor(pt.x / TILE), Math.floor(pt.y / TILE)),
        `${pier.id} landing`,
      ).toBe(true);
    }

    // 5. Steep waterfall drops have zero mid-channel floating ledges
    for (const [lx, lz] of ledges) {
      if (wet(lx, lz)) {
        const drop = Math.max(
          Math.abs(waterLine(lx, lz - 0.9) - waterLine(lx, lz + 0.9)),
          Math.abs(waterLine(lx - 0.9, lz) - waterLine(lx + 0.9, lz)),
        );
        expect(drop, `ledge (${lx},${lz}) not on steep waterfall`).toBeLessThanOrEqual(0.28);
      }
    }

    expect(STORYBOOK_LANDMARKS.filter((l) => l.hasChimneySmoke).length).toBeGreaterThanOrEqual(3);
    expect(STORYBOOK_BUTTERFLIES.length).toBeGreaterThanOrEqual(18);
    expect(STORYBOOK_COVE_LILIES.length).toBeGreaterThanOrEqual(6);
  });
});
