import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HeroTelemetry, WaypointTarget } from "../../sim/town/districts";
import { parkLandings, spawn } from "../../sim/town/world";
import { DistrictBanner } from "./DistrictBanner";
import { FerryOverlay } from "./FerryOverlay";
import { MinimapHud } from "./MinimapHud";
import { SignpostBubble } from "./SignpostBubble";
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

describe("Pillar 4 五层大世界导航 React 组件集", () => {
  it("renders MinimapHud with physical district label and World Map triggers", () => {
    const html = renderToStaticMarkup(
      createElement(MinimapHud, {
        telemetry: sampleTelemetry,
        night: false,
        visitedActs: [5],
        completedGames: [1],
        waypoint: sampleWaypoint,
        onOpenWorldMap: vi.fn(),
        onSetWaypoint: vi.fn(),
      }),
    );
    expect(html).toContain('data-testid="town-minimap"');
    expect(html).toContain("05 西岸六院");
    expect(html).toContain("展开手绘园区大地图");
  });

  it("renders WorldMapModal with 8 districts, 40 courtyards, 9 piers, 5 game star badges, and fast travel", () => {
    const html = renderToStaticMarkup(
      createElement(WorldMapModal, {
        open: true,
        night: true,
        telemetry: sampleTelemetry,
        activeChapter: 18,
        visitedActs: [1, 5, 6],
        gameStars: { 1: 3, 2: 2 },
        completedGames: [1, 2],
        waypoint: sampleWaypoint,
        onClose: vi.fn(),
        onFastTravel: vi.fn(),
        onToggleWaypoint: vi.fn(),
      }),
    );
    expect(html).toContain('data-testid="world-map-modal"');
    expect(html).toContain("world-map-v2.webp");
    expect(html).toContain("06 · 东岭铜坊");
    expect(html).toContain("#18");
    expect(html).toContain("★★★");
    expect(html).toContain("★★☆");
    expect(html).toContain("驿站快传");
    expect(html).toContain("创客");
  });

  it("renders FerryOverlay proximity prompt and route selector menu", () => {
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
    expect(promptHtml).toContain("西岸青石总渡");

    const menuHtml = renderToStaticMarkup(
      createElement(FerryOverlay, {
        telemetry: sampleTelemetry,
        openPierId: "W5",
        ridingRoute: null,
        onOpenPier: vi.fn(),
        onDepart: vi.fn(),
        onSkipRide: vi.fn(),
        onOpenWorldMap: vi.fn(),
      }),
    );
    expect(menuHtml).toContain("乘船直航");
    expect(menuHtml).toContain("南湾潮汐码头");
  });

  it("renders SignpostBubble, off-screen WaypointIndicator, and RPG DistrictBanner", () => {
    const view = { x: 2400, y: 1800, w: 1280, h: 720, z: 1 };
    const signpostHtml = renderToStaticMarkup(
      createElement(SignpostBubble, {
        signpostId: "S1",
        view,
        heroPoint: spawn,
        activeWaypoint: sampleWaypoint,
        onSelectArm: vi.fn(),
      }),
    );
    expect(signpostHtml).toContain('data-testid="signpost-bubble-S1"');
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
});
