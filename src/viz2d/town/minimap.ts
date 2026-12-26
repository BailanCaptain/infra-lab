import { type ActId, districtAt, type HeroTelemetry } from "../../sim/town/districts";
import { plots, roads, shore } from "../../sim/town/park";
import { WAYPOINTS } from "../../sim/town/waypoints";
import { quays } from "../../sim/town/wharf";
import {
  at,
  COLS,
  east,
  index,
  type Point,
  point,
  ROWS,
  south,
  UNIT,
  WORLD_H,
  WORLD_W,
  type World,
} from "../../sim/town/world";
import type { View } from "./camera";

export type MinimapPoiKind = "court" | "pier" | "game" | "guild";

export interface MinimapPoi {
  id: string;
  kind: MinimapPoiKind;
  x: number;
  z: number;
  visited?: boolean;
  active?: boolean;
}

export interface MinimapDrawInput {
  telemetry: HeroTelemetry;
  night: boolean;
  view?: View | null;
  path?: readonly Point[];
  waypoint?: { x: number; z: number } | null;
  pois?: readonly MinimapPoi[];
}

const BAKE_PX_PER_M = 4;
const WORLD_M_W = WORLD_W / UNIT; // 124m
const WORLD_M_H = WORLD_H / UNIT; // 96m
const BAKE_W = Math.round(WORLD_M_W * BAKE_PX_PER_M); // 496
const BAKE_H = Math.round(WORLD_M_H * BAKE_PX_PER_M); // 384

// Radar covers 44m x 33m around the player (~3.8 px/m on a 168x126 canvas).
export const RADAR_SPAN_X_M = 44;
export const RADAR_SPAN_Z_M = 33;

const DAY_BIOME: Record<ActId, string> = {
  1: "#5f8a58",
  2: "#6b9666",
  3: "#68986b",
  4: "#66915e",
  5: "#749e67",
  6: "#8c7f63",
  7: "#6f9568",
  8: "#8c936d",
};

const NIGHT_BIOME: Record<ActId, string> = {
  1: "#1b2d28",
  2: "#1d3130",
  3: "#1b3330",
  4: "#1c2e2b",
  5: "#20362f",
  6: "#2c2928",
  7: "#1f322f",
  8: "#252f35",
};

const bakedCache = new WeakMap<World, { day?: HTMLCanvasElement; night?: HTMLCanvasElement }>();
let proceduralDay: HTMLCanvasElement | null = null;
let proceduralNight: HTMLCanvasElement | null = null;

function worldToBake(x: number, z: number): [number, number] {
  return [(x + WORLD_M_W * 0.5) * BAKE_PX_PER_M, (z + WORLD_M_H * 0.5) * BAKE_PX_PER_M];
}

export function bakeMinimapTerrain(world: World | null | undefined, night: boolean): HTMLCanvasElement {
  if (world) {
    const slot = bakedCache.get(world) ?? {};
    const existing = night ? slot.night : slot.day;
    if (existing) return existing;
    const built = renderBaseCanvas(world, night);
    if (night) slot.night = built;
    else slot.day = built;
    bakedCache.set(world, slot);
    return built;
  }
  if (night) {
    proceduralNight ??= renderBaseCanvas(null, true);
    return proceduralNight;
  }
  proceduralDay ??= renderBaseCanvas(null, false);
  return proceduralDay;
}

function renderBaseCanvas(world: World | null, night: boolean): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = BAKE_W;
  canvas.height = BAKE_H;
  const g = canvas.getContext("2d")!;
  g.imageSmoothingEnabled = false;

  const palette = night ? NIGHT_BIOME : DAY_BIOME;
  const cellPx = 2;
  for (let py = 0; py < BAKE_H; py += cellPx) {
    const z = py / BAKE_PX_PER_M - WORLD_M_H * 0.5;
    for (let px = 0; px < BAKE_W; px += cellPx) {
      const x = px / BAKE_PX_PER_M - WORLD_M_W * 0.5;
      if (z >= shore(x)) {
        g.fillStyle = night ? "#112b3c" : "#276f81";
      } else {
        g.fillStyle = palette[districtAt(x, z)];
      }
      g.fillRect(px, py, cellPx, cellPx);
    }
  }

  // Exact water and bridge grid from World when mounted.
  if (world) {
    for (let row = 0; row < ROWS; row += 2) {
      for (let col = 0; col < COLS; col += 2) {
        const i = index(col, row);
        if (!world.water[i] && !world.bridge[i]) continue;
        const p = at(col, row);
        const [bx, by] = worldToBake(east(p), south(p));
        g.fillStyle = world.bridge[i] ? (night ? "#8c6a46" : "#d6a86e") : night ? "#195368" : "#2e968e";
        g.fillRect(Math.floor(bx), Math.floor(by), 2, 2);
      }
    }
  }

  // Sand trails & main footpaths.
  g.lineCap = "round";
  g.lineJoin = "round";
  g.strokeStyle = night ? "#4a4337" : "#dfca96";
  g.lineWidth = 3.2;
  for (const road of roads) {
    g.beginPath();
    road.forEach(([x, z], idx) => {
      const [bx, by] = worldToBake(x, z);
      if (idx === 0) g.moveTo(bx, by);
      else g.lineTo(bx, by);
    });
    g.stroke();
  }

  // Central West Bank decks and southern harbor quays.
  g.fillStyle = night ? "#5b4835" : "#c69760";
  const [dx0, dz0] = worldToBake(0, -2.5);
  g.fillRect(
    Math.round(dx0),
    Math.round(dz0),
    Math.round(8.5 * BAKE_PX_PER_M),
    Math.round(8.5 * BAKE_PX_PER_M),
  );
  const [cx0, cz0] = worldToBake(-9.1, 4.1);
  g.fillRect(
    Math.round(cx0),
    Math.round(cz0),
    Math.round(7.2 * BAKE_PX_PER_M),
    Math.round(5.2 * BAKE_PX_PER_M),
  );
  for (const [a, b, c, d] of quays) {
    const [qx, qy] = worldToBake(a, b);
    g.fillRect(
      Math.round(qx),
      Math.round(qy),
      Math.max(2, Math.round((c - a) * BAKE_PX_PER_M)),
      Math.max(2, Math.round((d - b) * BAKE_PX_PER_M)),
    );
  }

  // Courtyard stone/copper plinth footprints.
  for (const p of plots) {
    const [px, py] = worldToBake(p.x - p.width * 0.5, p.z - p.depth * 0.5);
    g.fillStyle = night ? "#3b4352" : "#b8afa0";
    g.fillRect(
      Math.round(px),
      Math.round(py),
      Math.max(3, Math.round(p.width * BAKE_PX_PER_M)),
      Math.max(3, Math.round(p.depth * BAKE_PX_PER_M)),
    );
  }
  return canvas;
}

export function radarPixelToWorld(
  px: number,
  py: number,
  width: number,
  height: number,
  heroX: number,
  heroZ: number,
): Point {
  const normX = px / Math.max(1, width) - 0.5;
  const normZ = py / Math.max(1, height) - 0.5;
  return point(heroX + normX * RADAR_SPAN_X_M, heroZ + normZ * RADAR_SPAN_Z_M);
}

export function createMinimapRadar(canvas: HTMLCanvasElement, world?: World | null) {
  let lastKey = "";

  function worldToRadar(
    x: number,
    z: number,
    heroX: number,
    heroZ: number,
    w: number,
    h: number,
  ): [number, number] {
    return [
      Math.round(((x - heroX) / RADAR_SPAN_X_M + 0.5) * w),
      Math.round(((z - heroZ) / RADAR_SPAN_Z_M + 0.5) * h),
    ];
  }

  function draw(input: MinimapDrawInput): boolean {
    const w = canvas.width;
    const h = canvas.height;
    const { telemetry, night, view, path, waypoint, pois } = input;
    const qx = Math.round(telemetry.x * 12);
    const qz = Math.round(telemetry.z * 12);
    const wx = waypoint ? Math.round(waypoint.x * 4) : "none";
    const wz = waypoint ? Math.round(waypoint.z * 4) : "none";
    const vx = view
      ? `${Math.round(view.x / 20)}:${Math.round(view.y / 20)}:${Math.round(view.z * 10)}`
      : "nv";
    const key = `${w}x${h}|${qx},${qz}|${telemetry.face}|${night ? 1 : 0}|${wx},${wz}|${vx}|${path?.length ?? 0}|${pois?.length ?? 0}`;
    if (key === lastKey) return false;
    lastKey = key;

    const g = canvas.getContext("2d");
    if (!g) return false;
    g.imageSmoothingEnabled = false;
    g.fillStyle = night ? "#0f1722" : "#3a5a46";
    g.fillRect(0, 0, w, h);

    const base = bakeMinimapTerrain(world, night);
    const srcW = RADAR_SPAN_X_M * BAKE_PX_PER_M;
    const srcH = RADAR_SPAN_Z_M * BAKE_PX_PER_M;
    const [centerBx, centerBz] = worldToBake(telemetry.x, telemetry.z);
    g.drawImage(
      base,
      Math.round(centerBx - srcW * 0.5),
      Math.round(centerBz - srcH * 0.5),
      srcW,
      srcH,
      0,
      0,
      w,
      h,
    );

    // Subtle camera frame when user pans away from hero.
    if (view && view.z > 0) {
      const viewCenterX = east({ x: view.x + view.w / (2 * view.z), y: view.y + view.h / (2 * view.z) });
      const viewCenterZ = south({ x: view.x + view.w / (2 * view.z), y: view.y + view.h / (2 * view.z) });
      if (Math.hypot(viewCenterX - telemetry.x, viewCenterZ - telemetry.z) > 1.8) {
        const spanW = (view.w / (view.z * UNIT) / RADAR_SPAN_X_M) * w;
        const spanH = (view.h / (view.z * UNIT) / RADAR_SPAN_Z_M) * h;
        const [fx, fy] = worldToRadar(viewCenterX, viewCenterZ, telemetry.x, telemetry.z, w, h);
        g.strokeStyle = night ? "#e6e8ec66" : "#11131555";
        g.lineWidth = 1;
        g.strokeRect(
          Math.round(fx - spanW * 0.5),
          Math.round(fy - spanH * 0.5),
          Math.round(spanW),
          Math.round(spanH),
        );
      }
    }

    // Active walking path breadcrumbs.
    if (path && path.length > 0) {
      g.fillStyle = night ? "#ffcf70" : "#e04f26";
      for (const wp of path) {
        const [px, py] = worldToRadar(east(wp), south(wp), telemetry.x, telemetry.z, w, h);
        if (px >= 2 && px < w - 2 && py >= 2 && py < h - 2) {
          g.fillRect(px - 1, py - 1, 2, 2);
        }
      }
    }

    // Default ferry pier markers + caller POIs.
    const markers: readonly MinimapPoi[] =
      pois ??
      WAYPOINTS.map((wp) => ({
        id: wp.id,
        kind: "pier" as const,
        x: wp.x,
        z: wp.z,
      }));
    for (const poi of markers) {
      const [px, py] = worldToRadar(poi.x, poi.z, telemetry.x, telemetry.z, w, h);
      if (px < 3 || px > w - 4 || py < 3 || py > h - 4) continue;
      if (poi.kind === "pier") {
        g.fillStyle = night ? "#8ea9ff" : "#3658d8";
        g.fillRect(px - 2, py - 2, 5, 5);
        g.fillStyle = "#ffffff";
        g.fillRect(px - 1, py - 1, 3, 3);
      } else if (poi.kind === "game") {
        g.fillStyle = "#c07a10";
        g.fillRect(px - 2, py - 2, 5, 5);
      } else {
        g.fillStyle = poi.active ? "#e04f26" : poi.visited ? "#0b877d" : night ? "#cbd3df" : "#fcfbf9";
        g.fillRect(px - 2, py - 2, 4, 4);
      }
    }

    // Tracked waypoint pin or perimeter-clamped directional indicator.
    if (waypoint) {
      const [wxPx, wzPx] = worldToRadar(waypoint.x, waypoint.z, telemetry.x, telemetry.z, w, h);
      const margin = 7;
      if (wxPx >= margin && wxPx <= w - margin && wzPx >= margin && wzPx <= h - margin) {
        g.fillStyle = "#111315";
        g.fillRect(wxPx - 3, wzPx - 3, 7, 7);
        g.fillStyle = "#e04f26";
        g.fillRect(wxPx - 2, wzPx - 2, 5, 5);
      } else {
        const angle = Math.atan2(waypoint.z - telemetry.z, waypoint.x - telemetry.x);
        const cx = w * 0.5;
        const cy = h * 0.5;
        const rx = cx - margin;
        const ry = cy - margin;
        const scale = 1 / Math.max(Math.abs(Math.cos(angle)) / rx, Math.abs(Math.sin(angle)) / ry, 1e-4);
        const ex = Math.round(cx + Math.cos(angle) * scale);
        const ey = Math.round(cy + Math.sin(angle) * scale);
        g.fillStyle = "#111315";
        g.fillRect(ex - 3, ey - 3, 7, 7);
        g.fillStyle = "#e04f26";
        g.fillRect(ex - 2, ey - 2, 5, 5);
      }
    }

    // Center hero directional pixel chevron (9x9 crisp pixel glyph).
    const cx = Math.round(w * 0.5);
    const cy = Math.round(h * 0.5);
    g.fillStyle = night ? "#0b0d11" : "#ffffff";
    g.fillRect(cx - 4, cy - 4, 9, 9);
    g.fillStyle = "#e04f26";
    g.fillRect(cx - 2, cy - 2, 5, 5);
    if (telemetry.face === "up") g.fillRect(cx - 1, cy - 4, 3, 2);
    else if (telemetry.face === "down") g.fillRect(cx - 1, cy + 3, 3, 2);
    else if (telemetry.face === "left") g.fillRect(cx - 4, cy - 1, 2, 3);
    else g.fillRect(cx + 3, cy - 1, 2, 3);

    return true;
  }

  return {
    draw,
    invalidate() {
      lastKey = "";
    },
  };
}
