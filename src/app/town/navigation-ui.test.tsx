import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { resolveNpcWorldCoord, stationById } from "../../content/town/npcCatalog";
import type { HeroTelemetry, WaypointTarget } from "../../sim/town/districts";
import { INITIAL_PROGRESSION, type ProgressionState } from "../../sim/town/progression";
import { evaluateShibaCompanion } from "../../sim/town/shibaCompanion";
import { east, parkLandings, point, projected, south, spawn, UNIT } from "../../sim/town/world";
import { Camera } from "../../viz2d/town/camera";
import { NPC_INTERACT_RADIUS_M as STAGE_NPC_RADIUS } from "../../viz2d/town/stage";
import { DistrictBanner } from "./DistrictBanner";
import { FerryOverlay } from "./FerryOverlay";
import { Film } from "./Film";
import { computeMinimapCameraBox, MinimapHud, minimapClientToWorld } from "./MinimapHud";
import { SignpostBubble } from "./SignpostBubble";
import {
  BOOKHOUSE_BADGE_TITLES,
  NPC_INTERACT_RADIUS_M,
  resolvePromptNpc,
  StageOverlay,
} from "./StageOverlay";
import { initial, Tour } from "./tour";
import { WaypointIndicator } from "./WaypointIndicator";
import { WorldMapModal } from "./WorldMapModal";

const sampleTelemetry: HeroTelemetry = {
  x: -3.5,
  z: 3.5,
  worldPoint: spawn,
  face: "down",
  walking: false,
  act: 5,
  nearPierId: "W5",
  nearSignpostId: "S1",
};

const sampleWaypoint: WaypointTarget = {
  kind: "court",
  id: "court-28",
  act: 6,
  chapter: 28,
  label: "#28 冲压锻台",
  point: parkLandings[28]!,
};

const freeProgression: ProgressionState = {
  unlockedChapter: 40,
  completedChapters: [1, 2, 3],
  freeRoam: true,
};

describe("3·2·3 八幕聚落导航、一幕一主动画控制条与反堆叠场景 HUD 组件集", () => {
  it("renders MinimapHud with live 1:1 baked valley miniature, 01->08 spine overlay, and 3·2·3 Enclave label", () => {
    const html = renderToStaticMarkup(
      createElement(MinimapHud, {
        telemetry: sampleTelemetry,
        night: false,
        visitedActs: [5],
        waypoint: sampleWaypoint,
        onOpenWorldMap: vi.fn(),
        onSetWaypoint: vi.fn(),
      }),
    );
    expect(html).toContain('data-testid="town-minimap"');
    expect(html).toContain("town-minimap-photo");
    expect(html).toContain("town-minimap-spine");
    expect(html).toContain("world-map-v2");
    expect(html).toContain("05 西岸晶格");
    expect(html).toContain("展开手绘园区大地图");
  });

  it("renders WorldMapModal with 3·2·3 01->08 directional spine SVG, 1.0x Enclave decluttering, and zero games", () => {
    const lockedHtml = renderToStaticMarkup(
      createElement(WorldMapModal, {
        open: true,
        night: true,
        telemetry: sampleTelemetry,
        activeChapter: 18,
        visitedActs: [1],
        progression: INITIAL_PROGRESSION,
        waypoint: sampleWaypoint,
        onClose: vi.fn(),
        onFastTravel: vi.fn(),
        onToggleWaypoint: vi.fn(),
        onToggleFreeRoam: vi.fn(),
      }),
    );
    expect(lockedHtml).toContain('data-testid="world-map-modal"');
    expect(lockedHtml).toContain("world-map-v2");
    expect(lockedHtml).toContain('data-testid="world-map-spine-ribbon"');
    expect(lockedHtml).toContain("worldmap-spine-arrow");
    expect(lockedHtml).toContain("01 · 北林字坊");
    expect(lockedHtml).toContain("06 · 铜坊锻台");
    expect(lockedHtml).toContain("08 · 南湾灯塔");
    expect(lockedHtml).toContain("循序主线 (0/40)");
    expect(lockedHtml).toContain("待解锁");
    expect(lockedHtml).toContain("开启自由探索解锁");
    expect(lockedHtml).not.toContain("游乐场");
    expect(lockedHtml).not.toContain("/12★");
    // 1.0x overview decluttering: only the 8 Enclave medallions appear on the map canvas until zoomed/filtered/searched
    expect((lockedHtml.match(/data-testid="world-map-enclave-/g) ?? []).length).toBe(8);
    expect((lockedHtml.match(/data-kind="court"/g) ?? []).length).toBe(0);

    const freeHtml = renderToStaticMarkup(
      createElement(WorldMapModal, {
        open: true,
        night: false,
        telemetry: sampleTelemetry,
        activeChapter: 18,
        visitedActs: [1, 5, 6],
        progression: freeProgression,
        waypoint: sampleWaypoint,
        onClose: vi.fn(),
        onFastTravel: vi.fn(),
        onToggleWaypoint: vi.fn(),
        onToggleFreeRoam: vi.fn(),
      }),
    );
    expect(freeHtml).toContain("自由探索");
    expect(freeHtml).toContain("驿站快传");
    expect(freeHtml).toContain("创客");
  });

  it("renders FerryOverlay proximity prompt, cloud-locked routes in sequential mode, and open routes in free-roam", () => {
    const promptHtml = renderToStaticMarkup(
      createElement(FerryOverlay, {
        telemetry: sampleTelemetry,
        openPierId: null,
        ridingRoute: null,
        onOpenPier: vi.fn(),
        onDepart: vi.fn(),
        onSkipRide: vi.fn(),
        onOpenWorldMap: vi.fn(),
      }),
    );
    expect(promptHtml).toContain("溪谷游船埠");
    expect(promptHtml).toContain("点击木船或按 E 登船顺流观景");

    const lockedMenuHtml = renderToStaticMarkup(
      createElement(FerryOverlay, {
        telemetry: sampleTelemetry,
        openPierId: "W5",
        ridingRoute: null,
        progression: INITIAL_PROGRESSION,
        onOpenPier: vi.fn(),
        onDepart: vi.fn(),
        onSkipRide: vi.fn(),
        onOpenWorldMap: vi.fn(),
      }),
    );
    expect(lockedMenuHtml).toContain("待解锁");

    const freeMenuHtml = renderToStaticMarkup(
      createElement(FerryOverlay, {
        telemetry: sampleTelemetry,
        openPierId: "W5",
        ridingRoute: null,
        progression: freeProgression,
        onOpenPier: vi.fn(),
        onDepart: vi.fn(),
        onSkipRide: vi.fn(),
        onOpenWorldMap: vi.fn(),
      }),
    );
    expect(freeMenuHtml).toContain("乘船直航");
  });

  it("renders SignpostBubble only on explicit pin/hover, top-docked WaypointIndicator, and RPG DistrictBanner", () => {
    const view = { x: 2400, y: 1800, w: 1280, h: 720, z: 1 };
    const silentSignpostHtml = renderToStaticMarkup(
      createElement(SignpostBubble, {
        signpostId: null,
        hoveredSignpostId: null,
        view,
        heroPoint: spawn,
        activeWaypoint: sampleWaypoint,
        onSelectArm: vi.fn(),
      }),
    );
    expect(silentSignpostHtml).toBe("");

    const signpostHtml = renderToStaticMarkup(
      createElement(SignpostBubble, {
        signpostId: "S1",
        hoveredSignpostId: "S2",
        view,
        heroPoint: spawn,
        activeWaypoint: sampleWaypoint,
        mainlineChapter: 18,
        onSelectArm: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(signpostHtml).toContain('data-testid="signpost-bubble-S1"');

    const indicatorHtml = renderToStaticMarkup(
      createElement(WaypointIndicator, {
        waypoint: sampleWaypoint,
        view,
        heroPoint: spawn,
        onFastTravel: vi.fn(),
        onClear: vi.fn(),
      }),
    );
    expect(indicatorHtml).toContain('data-testid="waypoint-indicator"');
    expect(indicatorHtml).toContain("top:18px");
    expect(indicatorHtml).toContain("#28 冲压锻台");

    const bannerHtml = renderToStaticMarkup(
      createElement(DistrictBanner, {
        banner: { act: 6, firstVisit: true, key: 1 },
        visitedActs: [5, 6],
      }),
    );
    expect(bannerHtml).toContain("✦ 新聚落发现");
  });

  it("renders anti-clutter StageOverlay (8 centerpiece plaques + 8 bookhouses + 01->08 ribbon + single NPC prompt) and 3D/2D Film switch", () => {
    const tour = new Tour({
      ...initial(),
      progression: { unlockedChapter: 2, completedChapters: [1], freeRoam: false },
    });
    const walkHtml = renderToStaticMarkup(
      createElement(StageOverlay, {
        tour,
        s: tour.get(),
        expanded: false,
      }),
    );
    // Only 8 centerpiece plaques + 8 bookhouses + 8 overview medallions (zero 40-chapter label soup!)
    expect((walkHtml.match(/data-testid="world-centerpiece-badge-/g) ?? []).length).toBe(8);
    expect((walkHtml.match(/data-testid="world-pavilion-badge-G/g) ?? []).length).toBe(8);
    expect(walkHtml).not.toContain("world-chapter-badge-");
    expect(walkHtml).toContain('data-testid="overview-flow-ribbon"');
    expect(walkHtml).toContain('data-testid="overview-district-badge-1"');
    expect(walkHtml).toContain("查看工坊");
    expect(walkHtml).toContain(BOOKHOUSE_BADGE_TITLES.G1);
    expect(walkHtml).toContain(BOOKHOUSE_BADGE_TITLES.G6);
    expect(BOOKHOUSE_BADGE_TITLES.G6).toBe("西湾铜坊藏书亭");

    // Proximity (<= 3.0m) expands ONLY the single nearest NPC interaction prompt
    const carver = stationById("npc-a1-carver")!;
    const carverCoord = resolveNpcWorldCoord(carver);
    const nearNpcHtml = renderToStaticMarkup(
      createElement(StageOverlay, {
        tour,
        s: tour.get(),
        expanded: false,
        heroPosition: { x: carverCoord.x + 1.2, z: carverCoord.z + 0.8 },
      }),
    );
    expect(nearNpcHtml).toContain('data-testid="world-npc-prompt"');
    expect(nearNpcHtml).toContain("#02 · 墨叔");
    expect(nearNpcHtml).toContain("E 互动");

    // Hovering an NPC beyond 3.0m labels it "点击互动" instead of misleading "E 互动"
    expect(NPC_INTERACT_RADIUS_M).toBe(STAGE_NPC_RADIUS);
    expect(NPC_INTERACT_RADIUS_M).toBe(3.0);
    // Live roaming Shiba pose overrides static spawn coords in prompt resolution
    const liveShibaPose = { ...evaluateShibaCompanion(1.5, 0, 0), x: 12.5, z: -6.2 };
    expect(resolvePromptNpc(null, { x: 13.8, z: -6.2 }, liveShibaPose)?.id).toBe("npc-a5-shiba");
    const farHoverHtml = renderToStaticMarkup(
      createElement(StageOverlay, {
        tour,
        s: tour.get(),
        expanded: false,
        hoveredNpcId: carver.id,
        heroPosition: { x: carverCoord.x + 8.0, z: carverCoord.z + 8.0 },
      }),
    );
    expect(farHoverHtml).toContain('data-testid="world-npc-prompt"');
    expect(farHoverHtml).toContain("点击互动");
    expect(farHoverHtml).not.toContain("E 互动");

    // DuelTransportBar exposes [2D 对照图解] button for non-paging/prefix trials (P1-3)
    const duelTour = new Tour();
    duelTour.setFreeRoam(true);
    duelTour.compare("long", 20);
    const duelHtml = renderToStaticMarkup(
      createElement(StageOverlay, {
        tour: duelTour,
        s: duelTour.get(),
        expanded: false,
      }),
    );
    expect(duelHtml).toContain('data-testid="duel-toggle-2d-btn"');
    expect(duelHtml).toContain("2D 对照图解");

    // Opening an in-place RPG dialogue card suppresses background centerpiece/bookhouse plaques
    tour.openNpc("npc-a1-courier");
    const rpgOpenOverlayHtml = renderToStaticMarkup(
      createElement(StageOverlay, {
        tour,
        s: tour.get(),
        expanded: false,
      }),
    );
    expect(rpgOpenOverlayHtml).not.toContain("town-world-labels");

    // Explicit 3D preview still works independently of the one-click film entry.
    // In sequential mode (Act 1 unlocked), locked Act 5 playAct is blocked and select option is disabled
    tour.playAct(5, { play: true, film: false });
    expect(tour.get().mode).toBe("walk");
    tour.playAct(1, { play: true, film: false });
    const seqBarHtml = renderToStaticMarkup(
      createElement(Film, {
        tour,
        s: tour.get(),
        night: false,
      }),
    );
    expect(seqBarHtml).toContain("（待解锁）");
    expect(seqBarHtml).toContain('disabled=""');

    tour.setFreeRoam(true);
    tour.playAct(5, { play: true, film: false });
    const barHtml = renderToStaticMarkup(
      createElement(Film, {
        tour,
        s: tour.get(),
        night: false,
      }),
    );
    expect(barHtml).toContain('data-testid="stage-transport-bar"');
    expect(barHtml).toContain("第 5 幕 · 唯一主动画");
    expect(barHtml).toContain('data-testid="toggle-2d-film-btn"');
    expect(barHtml).not.toContain('data-testid="workshop-theater"');

    tour.toggleFilm();
    const reelHtml = renderToStaticMarkup(
      createElement(Film, {
        tour,
        s: tour.get(),
        night: true,
      }),
    );
    expect(reelHtml).toContain('data-testid="workshop-theater"');
    expect(reelHtml).toContain('data-testid="collapse-2d-film-btn"');
  });

  it("主动播放直接展开画卷，仅看 3D 显示随节拍更新的主装置标注", () => {
    const tour = new Tour();
    const overlay = () =>
      renderToStaticMarkup(createElement(StageOverlay, { tour, s: tour.get(), expanded: false }));
    const film = () => renderToStaticMarkup(createElement(Film, { tour, s: tour.get(), night: false }));
    tour.playFlagship(1);
    expect(film()).toContain('data-testid="workshop-theater"');
    expect(film()).not.toContain('data-testid="stage-transport-bar"');
    expect(overlay()).not.toContain("stage-beat-callout");
    tour.toggleFilm();
    const first = overlay();
    expect(first).toContain('data-testid="stage-beat-callout"');
    expect(first).toContain('data-chapter="2"');
    tour.seek(14);
    const last = overlay();
    expect(last).toContain('data-testid="stage-beat-callout"');
    expect(last.match(/data-beat="([^"]+)"/)?.[1]).not.toBe(first.match(/data-beat="([^"]+)"/)?.[1]);
    tour.compare("long");
    expect(overlay()).not.toContain("stage-beat-callout");
  });

  it("projects minimap radar clicks and aligns computeMinimapCameraBox onto the 53° orthographic plane", () => {
    const worldPt = minimapClientToWorld(0.5, 0.5, -3.5, 3.5);
    expect(east(worldPt)).toBeCloseTo(-3.5, 1);
    expect(south(worldPt)).toBeCloseTo(3.5, 1);

    const camera = new Camera();
    camera.resize(1440, 900);
    const harborGround = point(29.5, 27.0);
    camera.select("stroll", projected(harborGround));
    camera.finish();

    const box = computeMinimapCameraBox(camera.view, 0, 0);
    expect(box).not.toBeNull();
    expect(box!.centerX).toBeCloseTo(29.5, 1);
    expect(box!.spanXMetres).toBeCloseTo(camera.view.w / (camera.view.z * UNIT), 2);
    expect(box!.spanProjYMetres).toBeCloseTo(camera.view.h / (camera.view.z * UNIT), 2);
    expect(computeMinimapCameraBox(camera.view, 29.5, 27.0)).toBeNull();
  });
});
