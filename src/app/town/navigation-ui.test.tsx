import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HeroTelemetry, WaypointTarget } from "../../sim/town/districts";
import { INITIAL_PROGRESSION, type ProgressionState } from "../../sim/town/progression";
import { parkLandings, spawn } from "../../sim/town/world";
import { DistrictBanner } from "./DistrictBanner";
import { FerryOverlay } from "./FerryOverlay";
import { MinimapHud } from "./MinimapHud";
import { SignpostBubble } from "./SignpostBubble";
import { BOOKHOUSE_BADGE_TITLES, StageOverlay } from "./StageOverlay";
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

describe("五层大世界导航与方案 A 循序进度 React 组件集", () => {
  it("renders MinimapHud with physical district label and World Map triggers", () => {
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
    expect(html).toContain("05 西岸六院");
    expect(html).toContain("展开手绘园区大地图");
    expect(html).not.toContain("town-minimap-map-btn");
  });

  it("renders WorldMapModal with bundled world-map-v2, Plan A cloud-lock, Free-Roam toggle, and zero games", () => {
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
    expect(lockedHtml).toContain("06 · 东岭铜坊");
    expect(lockedHtml).toContain("循序主线 (0/40)");
    expect(lockedHtml).toContain("待解锁");
    expect(lockedHtml).toContain("开启自由探索解锁");
    expect(lockedHtml).not.toContain("游乐场");
    expect(lockedHtml).not.toContain("/12★");
    // Progressive disclosure: default "all" view does not dump all 40 expanded courtyard pins at once
    const lockedCourtPinCount = (lockedHtml.match(/data-kind="court"/g) ?? []).length;
    expect(lockedCourtPinCount).toBeLessThan(12);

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
    // Completed Act 1 chapters outside focused Act 5 collapse into compact emerald seal dots
    expect(freeHtml).toContain("town-map-dot");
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
    expect(promptHtml).toContain("西岸青石总渡");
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
    expect(freeMenuHtml).toContain("南湾潮汐码头");

    // W3 -> W6 is 1-hop direct boat, W3 -> W7 is 2-hop connecting boat (乘船联航, NOT 驿钟快传),
    // and cross-watershed piers (e.g. W1/W5) remain 驿钟快传.
    const eastMenuHtml = renderToStaticMarkup(
      createElement(FerryOverlay, {
        telemetry: sampleTelemetry,
        openPierId: "W3",
        ridingRoute: null,
        progression: freeProgression,
        onOpenPier: vi.fn(),
        onDepart: vi.fn(),
        onSkipRide: vi.fn(),
        onOpenWorldMap: vi.fn(),
      }),
    );
    expect(eastMenuHtml).toContain("乘船直航 · 东坡铜坊驿");
    expect(eastMenuHtml).toContain("乘船联航 · 环洲摆渡埠");
    expect(eastMenuHtml).not.toContain("驿钟快传 · 环洲摆渡埠");
    expect(eastMenuHtml).toContain("驿钟快传 · 北林源流钟渡");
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
    // Pinned signpostId takes precedence over transient hoveredSignpostId
    expect(signpostHtml).toContain('data-testid="signpost-bubble-S1"');
    expect(signpostHtml).toContain("西岸六院岔路木牌");
    expect(signpostHtml).toContain("排班船闸");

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
    expect(indicatorHtml).toContain("快传");

    const bannerHtml = renderToStaticMarkup(
      createElement(DistrictBanner, {
        banner: { act: 6, firstVisit: true, key: 1 },
        visitedActs: [5, 6],
      }),
    );
    expect(bannerHtml).toContain("第六幕 · 东坡达芬奇铜坊");
    expect(bannerHtml).toContain("✦ 新聚落发现");
  });

  it("renders V5 in-world chapter badges (01..40), 8 bookhouse plaques, and courtyard gate signs in walk mode", () => {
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
    expect(walkHtml).toContain('data-testid="world-chapter-badge-1"');
    expect(walkHtml).toContain('data-act="1"');
    expect(walkHtml).toContain("一幕 · 01");
    expect(walkHtml).toContain('data-completed="true"');
    expect(walkHtml).toContain('data-testid="world-chapter-badge-2"');
    expect(walkHtml).toContain('data-main-target="true"');
    expect(walkHtml).toContain("源流递信台");
    expect(walkHtml).toContain('data-testid="world-pavilion-badge-G1"');
    expect(walkHtml).toContain('data-testid="world-boat-badge-W1"');
    expect(walkHtml).toContain('data-testid="overview-district-badge-1"');
    expect(walkHtml).toContain(BOOKHOUSE_BADGE_TITLES.G1);
    expect(walkHtml).toContain(BOOKHOUSE_BADGE_TITLES.G5);
    expect(walkHtml).toContain("第一幕 · 北林字坊");
    expect(walkHtml).toContain('data-locked="true"');

    const suppressedHtml = renderToStaticMarkup(
      createElement(StageOverlay, {
        tour,
        s: tour.get(),
        expanded: false,
        suppressed: true,
      }),
    );
    expect(suppressedHtml).not.toContain("town-world-labels");

    const filmHtml = renderToStaticMarkup(
      createElement(StageOverlay, {
        tour,
        s: { ...tour.get(), mode: "main" },
        expanded: false,
      }),
    );
    expect(filmHtml).not.toContain("town-world-labels");
  });
});
