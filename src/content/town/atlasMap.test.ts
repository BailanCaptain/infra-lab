import { describe, expect, it } from "vitest";
import { getReaderState } from "../wiki/index";
import {
  COURTYARD_PINS,
  DISTRICT_ATLAS,
  GAME_ARENA_PINS,
  GUILD_PAVILION_PINS,
  mapUvToWorld,
  searchAtlasNodes,
  signpostArmsWithLabels,
  WAYPOINT_PINS,
  worldMapAssetUrl,
  worldToMapUv,
} from "./atlasMap";
import { sites } from "./catalogue";

describe("atlasMap (手绘大地图 UV 锚点、206 篇藏书亭聚合与检索)", () => {
  it("covers 8 districts, 40 courtyards, 9 piers, 5 arcade games, and 206/206 wiki sites across 8 guild pavilions", () => {
    expect(worldMapAssetUrl()).toContain("assets/town/world-map-v2.webp");
    expect(DISTRICT_ATLAS).toHaveLength(8);
    expect(COURTYARD_PINS).toHaveLength(40);
    expect(WAYPOINT_PINS).toHaveLength(9);
    expect(GAME_ARENA_PINS).toHaveLength(5);
    expect(GUILD_PAVILION_PINS).toHaveLength(8);

    const totalGuildSites = GUILD_PAVILION_PINS.reduce((acc, g) => acc + g.counts.total, 0);
    expect(totalGuildSites).toBe(sites.length);
    expect(totalGuildSites).toBeGreaterThanOrEqual(206);

    // Act 4 maps to upper-center twin stone arch bridges & sluice waterfalls; Act 5 maps to left-center cherry-blossom & cafe terrace village.
    const act4 = DISTRICT_ATLAS[3]!;
    const act5 = DISTRICT_ATLAS[4]!;
    expect(act4.labelUv[0]).toBeGreaterThan(0.42);
    expect(act4.labelUv[0]).toBeLessThan(0.56);
    expect(act5.labelUv[0]).toBeGreaterThan(0.18);
    expect(act5.labelUv[0]).toBeLessThan(0.34);
  });

  it("warps every courtyard physical (x, z) accurately onto its illustrated map UV", () => {
    for (const pin of COURTYARD_PINS) {
      const { u, v } = worldToMapUv(pin.x, pin.z);
      expect(u, `court #${pin.chapter} u`).toBeCloseTo(pin.uv[0], 2);
      expect(v, `court #${pin.chapter} v`).toBeCloseTo(pin.uv[1], 2);

      const roundTrip = mapUvToWorld(pin.uv[0], pin.uv[1]);
      expect(roundTrip.x).toBeCloseTo(pin.worldPoint.x, 0);
      expect(roundTrip.y).toBeCloseTo(pin.worldPoint.y, 0);
    }
  });

  it("provides localized signpost arm labels and searches courts, piers, games, and 206 wiki nodes", () => {
    const s1Arms = signpostArmsWithLabels("S1");
    expect(s1Arms).toHaveLength(3);
    expect(s1Arms[0]?.arrow).toBe("↑");

    const { pages } = getReaderState();
    const pagedHits = searchAtlasNodes("PagedAttention", "all", pages);
    expect(pagedHits.some((h) => h.chapter === 18)).toBe(true);

    const paramHits = searchAtlasNodes("enable_npugraph_ex", "all", pages);
    expect(paramHits.length).toBeGreaterThan(0);

    const wikiHits = searchAtlasNodes("mooncake-connector", "guilds", pages);
    expect(wikiHits.length).toBeGreaterThan(0);

    const pierHits = searchAtlasNodes("铜坊驿", "piers");
    expect(pierHits[0]?.id).toBe("W6");
  });
});
