import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { mainSite, siteAt, sites } from "../../content/town/catalogue";
import { GUILD_PAVILION_LORE, guildSlotForPage } from "../../content/town/guildPavilions";
import { sitePracticeDestination, workshopLink } from "../../content/town/handoff";
import { insightSections } from "../../content/town/insightSections";
import { lessonNames, lessonSites } from "../../content/town/lessons";
import { NPC_STATIONS, stationById } from "../../content/town/npcCatalog";
import { headingSlug } from "../../content/wiki/anchors";
import { wikiBackLink } from "../../content/wiki/labLearningIntent";
import { diagnoseClockSupport } from "../../sim/pareto/a3/clockSupport";
import { evaluateWorkbenchDeployment } from "../../sim/pareto/a3/trace/deploymentEvaluator";
import { defaultRuntimeLoad } from "../../sim/pareto/a3/workbenchSnapshots";
import { shotSeconds } from "../../sim/town/demonstration";
import { defaults } from "../../sim/town/samples";
import { instrumentViews } from "../../sim/town/world";
import type { TownStage } from "../../viz2d/town/stage";
import { resolveWorkbenchUrlSnapshot } from "../tools/workbench/v25/shell/urlSnapshotResolver";
import { listWorkbenchModelPresets } from "../tools/workbench/workbenchSimBridge";
import { Docks } from "./Docks";
import { GuildPavilionDrawer } from "./GuildPavilionDrawer";
import { LessonPanel } from "./LessonPanel";
import { restore } from "./progress";
import { RpgDialogueHud } from "./RpgDialogueHud";
import { computeSignpostPlacement, SignpostBubble } from "./SignpostBubble";
import { activeChapterFor, initial, Tour } from "./tour";

function renderInRouter(element: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(MemoryRouter, null, element));
}

describe("工坊实践与工作台动态回放", () => {
  const presets = listWorkbenchModelPresets();
  function resolvePractice(href: string) {
    const params = new URLSearchParams(href.split("?")[1]);
    const snapshot = resolveWorkbenchUrlSnapshot(params, presets);
    expect(snapshot.parseError, href).toBeNull();
    expect(snapshot.parsed.stage, href).toBe(params.get("stage"));
    expect(snapshot.modelInput.presetId, href).toBe(params.get("preset"));
    return snapshot;
  }

  it("213 个站点与四堂课中所有运行和压测入口都能还原负载、通过部署准入和各池算子时钟诊断", () => {
    expect(sites).toHaveLength(213);
    expect(lessonNames).toHaveLength(4);
    const destinations = [
      ...sites.map((site) => sitePracticeDestination(site)),
      ...lessonNames.map((key) =>
        sitePracticeDestination(mainSite(lessonSites[key]), undefined, { key, inputs: defaults }),
      ),
    ];
    const counts = { live: 0, perf: 0 };
    for (const { href } of destinations) {
      const params = new URLSearchParams(href.split("?")[1]);
      const stage = params.get("stage");
      if (stage !== "live" && stage !== "perf") continue;
      counts[stage]++;
      const snapshot = resolvePractice(href);
      const report = evaluateWorkbenchDeployment({
        model: snapshot.modelInput,
        scriptText: snapshot.scriptText,
        overrides: snapshot.overridesA,
        jobs: snapshot.customJobs,
      });
      expect(report.canSimulateLive, `${href} ${report.blockerHeadline}`).toBe(true);
      expect(diagnoseClockSupport(report.primaryPlan), href).toBeNull();
      if (params.get("topology") === "pd") expect(report.decodePlan, href).not.toBeNull();
      if (report.decodePlan) expect(diagnoseClockSupport(report.decodePlan), href).toBeNull();
    }
    expect(counts).toEqual({ live: 87, perf: 6 });
  });

  it("GLM 单请求与并发请求在工作台分别还原为 1 和 24 并发", () => {
    const single = resolvePractice(sitePracticeDestination(siteAt("one-request")!).href);
    const multi = resolvePractice(sitePracticeDestination(siteAt("concurrent-requests")!).href);
    for (const snapshot of [single, multi]) {
      expect(snapshot.modelInput.presetId).toBe("glm-5-3-flash");
      expect(snapshot.view.stage).toBe("live");
    }
    expect(single.loadDraft).toMatchObject({ kind: "closed", concurrency: 1 });
    expect(single.customJobs?.[0]).toMatchObject({ input: 4, output: 16 });
    expect((multi.loadDraft ?? defaultRuntimeLoad("mixed")).concurrency).toBe(24);
  });

  it.each([false, true])("压测课按开闭环还原选定的扫点与负载 (closed=%s)", (closed) => {
    const benchmark = { closed, rate: 6, limit: 2, input: 32, output: 8 };
    const { href } = sitePracticeDestination(mainSite(lessonSites.benchmark), undefined, {
      key: "benchmark",
      inputs: { ...defaults, benchmark },
    });
    const { parsed, loadDraft, customJobs } = resolvePractice(href);
    expect(parsed.axisKind).toBe(closed ? "closed" : "open");
    expect(parsed.axisX).toBe(closed ? benchmark.limit : benchmark.rate);
    expect(loadDraft).toMatchObject({ kind: parsed.axisKind, concurrency: benchmark.limit });
    expect(parsed.externalWorkload?.qps).toBe(closed ? undefined : benchmark.rate);
    expect(customJobs?.[0]).toMatchObject({ input: benchmark.input, output: benchmark.output });
  });
});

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

  it("查看建筑保留未研习进度，共用匠人的两座工位分别进入运行和显存实验", () => {
    const tour = new Tour(initial());
    tour.setFreeRoam(true);
    for (const chapter of [13, 14]) {
      tour.showBuilding(chapter);
      const state = tour.get();
      const html = renderInRouter(createElement(Docks, { tour, s: state }));
      expect(state.progression.completedChapters).toHaveLength(0);
      expect(state.activeNpcId).toBeNull();
      expect(html).toContain("本幕章节与匠人");
      expect(html).toContain("town-analogy-fact");
      expect(html).toContain("town-meter-formula");
      expect(html).toContain(chapter === 13 ? "stage=live" : "stage=deploy");
      expect(html).toContain(`fromPage=${mainSite(chapter).id}`);
    }
  });

  it("同篇异常档案的预设、版本与回读锚点在建筑、人物、藏书亭保持一致，跨篇不串参", () => {
    const learningIntent = {
      version: 1,
      pageId: "tensor-parallel",
      targetVersion: "main",
      anchor: "切开以后要付的代价",
      caseId: "tp4-allreduce",
      presetId: "qwen3-32b",
    } as const;
    const tour = new Tour(initial());
    tour.setFreeRoam(true);
    tour.showBuilding(31);
    const building = () => renderInRouter(createElement(Docks, { tour, s: tour.get(), learningIntent }));
    const npc = renderInRouter(
      createElement(RpgDialogueHud, { stationId: "npc-a7-tp", onClose: vi.fn(), learningIntent }),
    );
    const shelf = renderInRouter(
      createElement(GuildPavilionDrawer, {
        open: true,
        pavilionId: "G7",
        initialPageId: learningIntent.pageId,
        onClose: vi.fn(),
        learningIntent,
      }),
    );
    for (const html of [building(), npc, shelf]) {
      expect(html).toContain("version=main&amp;preset=qwen3-32b");
      expect(html).toContain("stage=deploy");
      expect(html).toContain(wikiBackLink(learningIntent.pageId, learningIntent));
    }
    tour.showBuilding(30);
    expect(building()).not.toContain("preset=qwen3-32b");
    expect(building()).toContain("stage=live");
  });

  it("每位匠人及支线一次呈现全部算例、公式和关联小节，合站跟随实际入口章", () => {
    for (const station of NPC_STATIONS) {
      for (const chapter of station.spineChapters.length ? station.spineChapters : [station.primaryChapter]) {
        const site = station.spineChapters.length ? mainSite(chapter) : siteAt(station.primaryWikiId)!;
        const html = renderInRouter(
          createElement(RpgDialogueHud, { station, chapter, onClose: vi.fn(), onOpenPavilion: vi.fn() }),
        );
        expect(html, station.id).toContain("推理小知识点");
        expect(html).toContain("已研习");
        expect(html).toContain('class="town-rpg-formula"');
        expect(html).toContain(
          `href="/wiki/${site.id}#${encodeURIComponent(headingSlug(insightSections[site.id]!))}"`,
        );
        expect(html).toContain(sitePracticeDestination(site).href.replaceAll("&", "&amp;"));
        expect(html).not.toMatch(/rpg-opt|键 1|aria-pressed|选择定界/);
        const ledger = html.match(/<h3 [^>]*id="([^"]+)"[^>]*>([^<]+)<\/h3>\s*<dl [^>]*aria-labelledby="\1"/);
        expect(ledger?.[2], station.id).toBe(station.comparisonLabel);
        expect(html.match(/<dt>/g)).toHaveLength(station.comparisons.length);
      }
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

    // npc-a5-patcher has 5 relatedWikiIds (including Stage 3 M117 layer-execution-and-kv-ownership); all 5 must render
    const patcher = stationById("npc-a5-patcher")!;
    expect(patcher.relatedWikiIds).toHaveLength(5);
    expect(patcher.relatedWikiIds).toContain("layer-execution-and-kv-ownership");
    const patcherHtml = renderInRouter(
      createElement(RpgDialogueHud, {
        station: patcher,
        onOpenPavilion: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect((patcherHtml.match(/class="town-rpg-chip"/g) ?? []).length).toBe(5);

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
    expect(html).toContain('class="town-transfer"');
    expect(html).not.toContain("带参打开推理工作台");
  });

  it("回归锁死 P1-05/P2-02/P2-03/P2-06/P2-07/P2-09/P2-12/P2-13/P3-01/P3-07 跨层与交互契约", () => {
    // P2-02: M93 netloader-guide under #35 must NOT inject topology=pd
    const netloaderUrl = workshopLink(siteAt("netloader-guide")!);
    expect(netloaderUrl).not.toContain("topology=pd");
    // #35 pd-disaggregation & M59 mooncake-connector preserve exact connectors
    const pdUrl = workshopLink(siteAt("pd-disaggregation")!);
    expect(pdUrl).toContain("topology=pd");
    expect(pdUrl).toContain("connector=MooncakeLayerwiseConnector");
    const m59Url = workshopLink(siteAt("mooncake-connector")!);
    expect(m59Url).toContain("connector=MooncakeConnectorV1");

    // P2-06: Closed-loop benchmark omits load.qps so Workbench parses kind="closed"
    const benchSite = mainSite(lessonSites.benchmark);
    const openBench = workshopLink(benchSite, {
      key: "benchmark",
      inputs: { ...defaults, benchmark: { ...defaults.benchmark, closed: false, rate: 3 } },
    });
    const closedBench = workshopLink(benchSite, {
      key: "benchmark",
      inputs: { ...defaults, benchmark: { ...defaults.benchmark, closed: true, rate: 3, limit: 4 } },
    });
    expect(openBench).toContain("load.qps=3");
    expect(closedBench).not.toContain("load.qps=");
    expect(closedBench).toContain("load.concurrency=4");

    // Read-only examples launch a reproducible baseline.
    const loom = stationById("npc-a1-loom")!;
    const loomHtml = renderInRouter(createElement(RpgDialogueHud, { station: loom, onClose: vi.fn() }));
    expect(loomHtml).toContain("模型计算演示");
    expect(loomHtml).toContain("#/model?");
    expect(loomHtml).toContain("step=10");
    expect(loomHtml).toContain("fromPage=matmul-and-weights");

    const op = stationById("npc-a5-operator")!;
    const opHtml = renderInRouter(createElement(RpgDialogueHud, { station: op, onClose: vi.fn() }));
    expect(opHtml).toContain("batchTokens=256");
    expect(opHtml).toContain("stage=live");
    expect(opHtml).toContain("运行性能仿真");

    const harbor = stationById("npc-a8-harbormaster")!;
    const harborHtml = renderInRouter(createElement(RpgDialogueHud, { station: harbor, onClose: vi.fn() }));
    expect(harborHtml).toContain("u=0.92");
    expect(harborHtml).toContain("stage=deploy");
    expect(harborHtml).toContain("显存与部署试算");

    // P1-05: wikiBackLink preserves ?ver= & #anchor on matching pageId
    expect(
      wikiBackLink("tensor-parallel", {
        version: 1,
        pageId: "tensor-parallel",
        anchor: "切开以后要付的代价",
        targetVersion: "v0.34.0",
        caseId: "tp4-allreduce",
      }),
    ).toBe(`/wiki/tensor-parallel?ver=v0.34.0#${encodeURIComponent("切开以后要付的代价")}`);

    // P2-03, P2-09, P2-12, P2-13: Tour contracts
    const tour = new Tour({ ...initial() });
    const select = vi.fn();
    const cancelFerry = vi.fn();
    const bookmark = vi.fn(() => vi.fn());
    const setProgression = vi.fn();
    const invalidate = vi.fn();
    const pause = vi.fn();
    const frameEnclave = vi.fn();
    tour.stage = {
      select,
      cancelFerry,
      bookmark,
      setProgression,
      invalidate,
      pause,
      frameEnclave,
    } as unknown as TownStage;

    // P2-12: Same-act visible NPC (#02) immediate completion persists even when unlockedChapter === 1
    tour.openNpc("npc-a1-carver");
    expect(tour.get().progression.completedChapters).toContain(2);
    expect(tour.get().progression.unlockedChapter).toBe(1);
    // Completing #01 afterwards smoothly advances unlockedChapter past already-completed #02 to #03!
    tour.openNpc("npc-a1-courier");
    expect(tour.get().progression.completedChapters).toEqual([1, 2]);
    expect(tour.get().progression.unlockedChapter).toBe(3);

    // P2-03: Deep-link fly() frames each outer court's own instrumentView (#23/#25/#31/#33/#36/#40)
    tour.setFreeRoam(true);
    for (const ch of [23, 25, 31, 33, 36, 40]) {
      select.mockClear();
      tour.fly(mainSite(ch));
      expect(select).toHaveBeenCalledWith("focus", instrumentViews[ch]);
    }

    // P2-09: compare() cancels any active ferry BEFORE bookmarking camera
    cancelFerry.mockClear();
    tour.compare();
    expect(cancelFerry).toHaveBeenCalledWith(true);

    // P2-13: Switching from Act 7 (26.0s) to Act 1 NPC resets main.time cleanly inside Act 1 bounds
    tour.compare(); // exit compare
    tour.playAct(7, { play: false, progress: 0.9 });
    expect(tour.get().main.time).toBeGreaterThan(25);
    tour.openNpc("npc-a1-courier");
    expect(tour.get().chapter).toBe(1);
    expect(tour.get().main.time).toBe(0);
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

  it("SignpostBubble renders locked-act progression badge, close button, and top-edge below-plinth flip", () => {
    const s2Html = renderInRouter(
      createElement(SignpostBubble, {
        signpostId: "S2",
        view: { x: 1200, y: 1200, z: 0.9, w: 1440, h: 900 },
        heroPoint: { x: 1850, y: 1380 },
        activeWaypoint: null,
        maxUnlockedAct: 1,
        freeRoam: false,
        onSelectArm: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(s2Html).toContain('data-testid="signpost-bubble-S2"');
    expect(s2Html).toContain('aria-label="收起木路牌"');
    // Same-act arms (#2 & W1 in Act 1) stay unlocked while cross-act arm (#5 in Act 2) renders locked
    expect((s2Html.match(/data-locked="true"/g) ?? []).length).toBe(1);
    expect(s2Html).toContain("第2幕");

    // Top-clipped signpost automatically flips below its stone plinth instead of covering the 3D blades
    const topClipView = { x: 1880, y: 1315, z: 1.05, w: 1440, h: 900 };
    const s2 = {
      id: "S2",
      act: 1 as const,
      x: -23.5,
      z: -25.5,
      standPoint: { x: 1925, y: 1125 },
      bounds: [-23.67, -25.67, -23.33, -25.33] as const,
      arms: [],
    };
    const placed = computeSignpostPlacement(s2, 284, 150, topClipView);
    expect(placed?.flipBelow).toBe(true);
  });
});
