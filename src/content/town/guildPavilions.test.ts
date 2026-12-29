import { describe, expect, it } from "vitest";
import { PRIMARY_READING_STOP_IDS } from "../wiki/reading-paths";
import registryJson from "../wiki/registry.json";
import { registrySchema } from "../wiki/schema";
import { buildToc } from "../wiki/toc";
import { sites } from "./catalogue";
import { ALL_GUILD_SLOTS, buildGuildCatalogues, filterGuildItems, guildSlotForPage } from "./guildPavilions";

const { pages } = registrySchema.parse(registryJson);

describe("八幕行会藏书亭 212/212 Wiki 零遗漏归档 (guildPavilions)", () => {
  it("212 篇知识库词条 100% 无重复、零遗漏收编进 8 座分区行会藏书亭", () => {
    const tocIds = buildToc(pages).flatMap((part) =>
      part.sections.flatMap((sec) => sec.pages.map((p) => p.id)),
    );
    expect(tocIds).toHaveLength(212);
    expect(ALL_GUILD_SLOTS).toHaveLength(212);

    const slotIds = ALL_GUILD_SLOTS.map((s) => s.pageId);
    expect(new Set(slotIds).size).toBe(212);
    expect(slotIds.slice().sort()).toEqual(tocIds.slice().sort());
    expect(slotIds.slice().sort()).toEqual(
      sites
        .map((s) => s.id)
        .slice()
        .sort(),
    );

    const catalogues = buildGuildCatalogues(pages);
    expect(catalogues).toHaveLength(8);

    const totalMain = catalogues.reduce((sum, c) => sum + c.mainCourts.length, 0);
    const totalTopic = catalogues.reduce((sum, c) => sum + c.topicShelf.length, 0);
    const totalValve = catalogues.reduce((sum, c) => sum + c.valveBench.length, 0);

    expect(totalMain).toBe(40);
    expect(totalTopic).toBe(118); // 116 wiki_lectern + 2 archive_board
    expect(totalValve).toBe(54); // 54 param_valve
    expect(totalMain + totalTopic + totalValve).toBe(212);

    const mainIds = ALL_GUILD_SLOTS.filter((s) => s.shelf === "main").map((s) => s.pageId);
    expect(mainIds).toEqual(PRIMARY_READING_STOP_IDS);
  });

  it("每幕藏书亭均支持按主线院落/延伸书架/铜轮参数台分区检索与 pageId 逆向定位", () => {
    const catalogues = buildGuildCatalogues(pages);
    // Act 5 West Bank Vertical Slice (G5): 6 main courts + 19 topic scrolls + 4 tuning valves = 29
    const g5 = catalogues.find((c) => c.pavilion.id === "G5")!;
    expect(g5.mainCourts).toHaveLength(6);
    expect(g5.topicShelf).toHaveLength(19);
    expect(g5.valveBench).toHaveLength(4);
    expect(g5.allItems).toHaveLength(29);

    // Act 7 Strait (G7) absorbs all 29 scattered island/wharf valves cleanly into its valve bench
    const g7 = catalogues.find((c) => c.pavilion.id === "G7")!;
    expect(g7.valveBench).toHaveLength(29);
    expect(g7.allItems).toHaveLength(58);
    expect(filterGuildItems(g7, "valve", "eplb").length).toBeGreaterThan(0);

    // Act 6 Foundry (G6) finds mlapo on the copper valve bench
    const g6 = catalogues.find((c) => c.pavilion.id === "G6")!;
    expect(g6.valveBench).toHaveLength(10);
    expect(g6.allItems).toHaveLength(37);
    const mlapoHits = filterGuildItems(g6, "valve", "mlapo");
    expect(mlapoHits.length).toBeGreaterThan(0);
    expect(guildSlotForPage(mlapoHits[0]!.pageId)?.pavilionId).toBe("G6");
  });
});
