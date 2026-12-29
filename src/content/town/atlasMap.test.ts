import { describe, expect, it } from "vitest";
import { getReaderState } from "../wiki/index";
import {
  COURTYARD_PINS,
  DISTRICT_ATLAS,
  FERRY_SVG_PATHS,
  GUILD_PAVILION_PINS,
  mapUvToWorld,
  SEQUENTIAL_SPINE_SVG_PATH,
  SEQUENTIAL_SPINE_UV_POINTS,
  searchAtlasNodes,
  signpostArmsWithLabels,
  WAYPOINT_PINS,
  WORLD_MAP_HEIGHT,
  WORLD_MAP_WIDTH,
  worldMapAssetUrl,
  worldToMapUv,
} from "./atlasMap";
import { sites } from "./catalogue";

describe("atlasMap (1:1 实景鸟瞰大地图静态打包导入、零偏差正交 UV 锚点与 213 篇藏书亭检索)", () => {
  it("bundles 1600x900 live 3D world-map-v2.webp statically and covers 8 districts, 40 courtyards, 9 piers, and 213/213 wiki sites", () => {
    const mapUrl = worldMapAssetUrl();
    expect(mapUrl).toBeTruthy();
    expect(mapUrl.includes("world-map-v2") || mapUrl.startsWith("data:image/webp")).toBe(true);
    expect(WORLD_MAP_WIDTH).toBe(1600);
    expect(WORLD_MAP_HEIGHT).toBe(900);
    expect(DISTRICT_ATLAS).toHaveLength(8);
    expect(COURTYARD_PINS).toHaveLength(40);
    expect(WAYPOINT_PINS).toHaveLength(9);
    expect(GUILD_PAVILION_PINS).toHaveLength(8);
    expect(FERRY_SVG_PATHS.length).toBeGreaterThanOrEqual(8);

    const totalGuildSites = GUILD_PAVILION_PINS.reduce((acc, g) => acc + g.counts.total, 0);
    expect(totalGuildSites).toBe(sites.length);
    expect(totalGuildSites).toBe(213);

    // 1:1 live 3D `3 · 2 · 3` Sequential S-Ribbon geography:
    // Top Row (W -> E): Act 1 -> Act 2 -> Act 3
    // Middle Valley (Right -> Center-West): Act 4 -> Act 5
    // Bottom Harbor (W -> E): Act 6 -> Act 7 -> Act 8
    const [act1, act2, act3, act4, act5, act6, act7, act8] = DISTRICT_ATLAS as unknown as [
      (typeof DISTRICT_ATLAS)[number],
      (typeof DISTRICT_ATLAS)[number],
      (typeof DISTRICT_ATLAS)[number],
      (typeof DISTRICT_ATLAS)[number],
      (typeof DISTRICT_ATLAS)[number],
      (typeof DISTRICT_ATLAS)[number],
      (typeof DISTRICT_ATLAS)[number],
      (typeof DISTRICT_ATLAS)[number],
    ];
    expect(act1.labelUv[0]).toBeLessThan(act2.labelUv[0]);
    expect(act2.labelUv[0]).toBeLessThan(act3.labelUv[0]);
    expect(act1.labelUv[1]).toBeLessThan(0.32);
    expect(act2.labelUv[1]).toBeLessThan(0.32);
    expect(act3.labelUv[1]).toBeLessThan(0.32);

    expect(act4.labelUv[0]).toBeGreaterThan(act5.labelUv[0]);
    expect(act4.labelUv[1]).toBeGreaterThan(0.3);
    expect(act4.labelUv[1]).toBeLessThan(0.62);
    expect(act5.labelUv[1]).toBeGreaterThan(0.34);
    expect(act5.labelUv[1]).toBeLessThan(0.64);

    expect(act6.labelUv[0]).toBeLessThan(act7.labelUv[0]);
    expect(act7.labelUv[0]).toBeLessThan(act8.labelUv[0]);
    expect(act6.labelUv[1]).toBeGreaterThan(0.66);
    expect(act7.labelUv[1]).toBeGreaterThan(0.66);
    expect(act8.labelUv[1]).toBeGreaterThan(0.66);
    expect(act6.shortName).toBe("铜坊锻台");

    expect(SEQUENTIAL_SPINE_UV_POINTS).toHaveLength(8);
    expect(SEQUENTIAL_SPINE_SVG_PATH.startsWith("M ")).toBe(true);
    expect(SEQUENTIAL_SPINE_SVG_PATH.includes(" Q ")).toBe(true);
  });

  it("projects all 40 courtyards, 9 piers, and 8 bookhouses 1:1 onto live 3D overview UV with zero clipping", () => {
    for (const pin of COURTYARD_PINS) {
      const { u, v } = worldToMapUv(pin.x, pin.z);
      expect(u, `court #${pin.chapter} u`).toBeCloseTo(pin.uv[0], 3);
      expect(v, `court #${pin.chapter} v`).toBeCloseTo(pin.uv[1], 3);
      expect(u).toBeGreaterThan(0.05);
      expect(u).toBeLessThan(0.95);
      expect(v).toBeGreaterThan(0.05);
      expect(v).toBeLessThan(0.95);

      const roundTrip = mapUvToWorld(pin.uv[0], pin.uv[1]);
      expect(roundTrip.x).toBeCloseTo(pin.worldPoint.x, 0);
      expect(roundTrip.y).toBeCloseTo(pin.worldPoint.y, 0);
    }

    for (const pier of WAYPOINT_PINS) {
      const { u, v } = worldToMapUv(pier.node.x, pier.node.z);
      expect(u, `pier ${pier.id} u`).toBeCloseTo(pier.uv[0], 3);
      expect(v, `pier ${pier.id} v`).toBeCloseTo(pier.uv[1], 3);
      expect(u).toBeGreaterThan(0.05);
      expect(u).toBeLessThan(0.95);
      expect(v).toBeGreaterThan(0.05);
      expect(v).toBeLessThan(0.95);
    }

    for (const guild of GUILD_PAVILION_PINS) {
      expect(guild.uv[0], `guild ${guild.id} u`).toBeGreaterThan(0.05);
      expect(guild.uv[0], `guild ${guild.id} u`).toBeLessThan(0.95);
      expect(guild.uv[1], `guild ${guild.id} v`).toBeGreaterThan(0.05);
      expect(guild.uv[1], `guild ${guild.id} v`).toBeLessThan(0.95);
    }

    // Steep-slope bisection round-trip accuracy (P2-26: e.g. East Foundry slope (48.7, -21.9))
    for (const [sx, sz] of [
      [48.7, -21.9],
      [-39.8, -28.0],
      [-14.35, 1.58],
      [35.0, 22.54],
      [-7.03, 33.36],
    ] as const) {
      const uv = worldToMapUv(sx, sz);
      const back = mapUvToWorld(uv.u, uv.v);
      const bx = (back.x - 3100) / 50;
      const bz = (back.y - 2400) / 50;
      const backUv = worldToMapUv(bx, bz);
      expect(Math.abs(backUv.u - uv.u)).toBeLessThan(1e-4);
      expect(Math.abs(backUv.v - uv.v)).toBeLessThan(1e-4);
      expect(Math.hypot(bx - sx, bz - sz)).toBeLessThan(0.01);
    }

    // Ferry SVG routes are sampled along 24 Catmull-Rom segments at waterLine elevation
    for (const route of FERRY_SVG_PATHS) {
      expect(route.d.split(" L ").length).toBe(25);
    }
  });

  it("provides localized signpost arm labels and searches courts, piers, and 213 wiki nodes", () => {
    const s1Arms = signpostArmsWithLabels("S1");
    expect(s1Arms).toHaveLength(3);
    expect(s1Arms[0]?.arrow).toBe("↙");

    const { pages } = getReaderState();
    const pagedHits = searchAtlasNodes("PagedAttention", "all", pages);
    expect(pagedHits.some((h) => h.chapter === 18)).toBe(true);

    const paramHits = searchAtlasNodes("enable_npugraph_ex", "all", pages);
    expect(paramHits.length).toBeGreaterThan(0);

    const paddedHashHits = searchAtlasNodes("#01", "all", pages);
    expect(paddedHashHits[0]?.chapter).toBe(1);
    const paddedPlainHits = searchAtlasNodes("01", "all", pages);
    expect(paddedPlainHits[0]?.chapter).toBe(1);
    // Exact numeric chapter queries must rank #08 / #29 / #32 strictly first
    expect(searchAtlasNodes("8", "all", pages)[0]?.chapter).toBe(8);
    expect(searchAtlasNodes("29", "all", pages)[0]?.chapter).toBe(29);
    expect(searchAtlasNodes("32", "all", pages)[0]?.chapter).toBe(32);

    const wikiHits = searchAtlasNodes("mooncake-connector", "guilds", pages);
    expect(wikiHits.length).toBeGreaterThan(0);
    const firstWiki = wikiHits[0]!;
    expect(firstWiki.target.point).toEqual(GUILD_PAVILION_PINS[firstWiki.act - 1]!.worldPoint);

    const pierHits = searchAtlasNodes("铜坊驿", "piers");
    expect(pierHits[0]?.id).toBe("W6");
  });
});
