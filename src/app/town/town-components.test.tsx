import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { GUILD_PAVILION_LORE, guildSlotForPage } from "../../content/town/guildPavilions";
import { lessonNames } from "../../content/town/lessons";
import { stationById } from "../../content/town/npcCatalog";
import { shotSeconds } from "../../sim/town/demonstration";
import { Docks } from "./Docks";
import { GuildPavilionDrawer } from "./GuildPavilionDrawer";
import { LessonPanel } from "./LessonPanel";
import { restore } from "./progress";
import { RpgDialogueHud } from "./RpgDialogueHud";
import { activeChapterFor, initial, Tour } from "./tour";

function renderInRouter(element: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(MemoryRouter, null, element));
}

describe("Town UI Component Contracts (Docks, RpgDialogueHud, LessonPanel, GuildPavilionDrawer)", () => {
  it("Docks MainDetails syncs chapter title & insight to the active scrubbed step (P1-3)", () => {
    const tour = new Tour({ ...initial() });
    tour.setFreeRoam(true);
    tour.playAct(5, { play: false });
    // Scrub Act 5 to Step 4 (index 3 -> Chapter 20 Chunked Prefill)
    tour.seek(3 * shotSeconds + 0.5);
    tour.panel("details");

    const html = renderInRouter(createElement(Docks, { tour, s: tour.get() }));
    expect(html).toContain("第 5 幕");
    expect(html).toContain("第 20 章");
    expect(html).toContain("第 4/4 步");
    expect(html).toContain("fromPage=chunked-prefill");
    expect(html).toContain("batchTokens=256");
    expect(html).not.toContain("第 18 章　·　第 4/4 步");
    expect(html).not.toContain("fromPage=paged-attention");

    // Pressing C (compare) on Act 5 Step 4 must preserve Chapter 20 across MainDetails & Transfer
    tour.compare();
    tour.panel("details");
    expect(activeChapterFor(tour.get())).toBe(20);
    const duelHtml = renderInRouter(createElement(Docks, { tour, s: tour.get() }));
    expect(duelHtml).toContain("第 20 章");
    expect(duelHtml).toContain("fromPage=chunked-prefill");
    expect(duelHtml).not.toContain("第 18 章　·　第 4/4 步");
  });

  it("exiting deep-link scope clamps in-memory resume chapter to persisted unlocked progression (P2-5)", () => {
    const tour = new Tour({ ...initial() });
    tour.unlockForDeepLink(18);
    tour.playAct(5, { play: false, progress: 0.75 });
    expect(tour.get().chapter).toBe(18);

    tour.exitDeepLinkScope();
    expect(tour.get().progression.freeRoam).toBe(false);
    expect(tour.get().progression.unlockedChapter).toBe(1);
    expect(tour.get().chapter).toBe(1);

    tour.resume();
    expect(tour.get().chapter).toBe(1);
  });

  it("progress.restore rejects corrupted non-object progression values without expanding unlocks (P3-3)", () => {
    const prevStorage = globalThis.localStorage;
    const store = new Map<string, string>([
      ["infra-lab:water-town:v2", JSON.stringify({ chapter: 37, main: 4, progression: false })],
    ]);
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
    try {
      const restored = restore();
      expect(restored.progression.unlockedChapter).toBe(1);
      expect(restored.chapter).toBe(1);
    } finally {
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: prevStorage });
    }
  });

  it("RpgDialogueHud displays human-readable page titles instead of raw hashed param slugs and renders all related chips (P2-7)", () => {
    // npc-a6-flash has hashed param slugs (`enable-mlapo-e6204d2b22cd`, `weight-nz-mode-b9cf06865b95`)
    const flash = stationById("npc-a6-flash")!;
    const flashHtml = renderInRouter(
      createElement(RpgDialogueHud, {
        station: flash,
        onOpenPavilion: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(flashHtml).toContain('data-testid="rpg-dialogue-hud"');
    expect(flashHtml).not.toContain("enable-mlapo-e6204d2b22cd");
    expect(flashHtml).not.toContain("weight-nz-mode-b9cf06865b95");

    // npc-a5-patcher has 4 relatedWikiIds; all 4 must render (no silent .slice(0, 3) truncation)
    const patcher = stationById("npc-a5-patcher")!;
    expect(patcher.relatedWikiIds).toHaveLength(4);
    const patcherHtml = renderInRouter(
      createElement(RpgDialogueHud, {
        station: patcher,
        onOpenPavilion: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect((patcherHtml.match(/class="town-rpg-chip"/g) ?? []).length).toBe(4);

    // Cross-act related wiki IDs map to their true Guild Pavilion via guildSlotForPage
    expect(guildSlotForPage("sleep-mode")?.pavilionId).toBe("G6");
    expect(guildSlotForPage("vllm-ascend-for-rl")?.pavilionId).toBe("G4");
    expect(guildSlotForPage("multimodal-encoder-cache")?.pavilionId).toBe("G2");
  });

  it("GuildPavilionDrawer displays unified 3-2-3 district & West Bay copper foundry names (P1-5)", () => {
    const html = renderInRouter(
      createElement(GuildPavilionDrawer, {
        open: true,
        pavilionId: "G6",
        onClose: vi.fn(),
      }),
    );
    expect(html).toContain(GUILD_PAVILION_LORE.G6.title);
    expect(html).toContain("西湾铜坊藏书亭");
    expect(html).not.toContain("东坡铜坊");
    expect(html).not.toContain("东岭铜坊");
  });

  it("LessonPanel renders all four topical experiment courses cleanly including benchmark trace table", () => {
    for (const key of lessonNames) {
      const tour = new Tour();
      tour.openLesson(key);
      const html = renderInRouter(createElement(LessonPanel, { tour, s: tour.get() }));
      expect(html).toContain("返回主线");
      if (key === "benchmark") {
        expect(html).toContain("TPOT(C)");
      }
    }
  });
});
