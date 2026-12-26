import { Compass, Map as MapIcon, Search } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import {
  COURTYARD_PINS,
  districtMeta,
  GAME_ARENA_PINS,
  GUILD_PAVILION_PINS,
  WAYPOINT_PINS,
} from "../../content/town/atlasMap";
import { districtAt, type HeroTelemetry, type WaypointTarget } from "../../sim/town/districts";
import type { GameId } from "../../sim/town/replay";
import { east, type Point, south, type World } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";
import { createMinimapRadar, type MinimapPoi, radarPixelToWorld } from "../../viz2d/town/minimap";

export interface MinimapHudProps {
  world?: World | null;
  telemetry: HeroTelemetry;
  view?: View | null;
  night: boolean;
  activeChapter?: number;
  heroPath?: readonly Point[];
  visitedActs: readonly number[];
  completedGames: readonly GameId[];
  waypoint: WaypointTarget | null;
  onOpenWorldMap: (focusSearch?: boolean) => void;
  onSetWaypoint: (target: WaypointTarget | null) => void;
  onWalkTo?: (point: Point) => void;
}

const CANVAS_W = 170;
const CANVAS_H = 120;

export function MinimapHud({
  world,
  telemetry,
  view,
  night,
  activeChapter,
  heroPath,
  visitedActs,
  waypoint,
  onOpenWorldMap,
  onSetWaypoint,
  onWalkTo,
}: MinimapHudProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const radarRef = useRef<ReturnType<typeof createMinimapRadar> | null>(null);
  const district = districtMeta(telemetry.act);

  const pois = useMemo<MinimapPoi[]>(() => {
    const items: MinimapPoi[] = [];
    for (const c of COURTYARD_PINS) {
      items.push({
        id: `court-${c.chapter}`,
        kind: "court",
        x: c.x,
        z: c.z,
        visited: visitedActs.includes(c.act),
        active: activeChapter === c.chapter,
      });
    }
    for (const p of WAYPOINT_PINS) {
      items.push({ id: p.id, kind: "pier", x: p.node.x, z: p.node.z });
    }
    for (const g of GAME_ARENA_PINS) {
      items.push({
        id: `game-${g.gameId}`,
        kind: "game",
        x: east(g.worldPoint),
        z: south(g.worldPoint),
      });
    }
    for (const guild of GUILD_PAVILION_PINS) {
      items.push({
        id: guild.id,
        kind: "guild",
        x: east(guild.worldPoint) + 0.8,
        z: south(guild.worldPoint) - 0.6,
      });
    }
    return items;
  }, [activeChapter, visitedActs]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const radar = createMinimapRadar(el, world);
    radarRef.current = radar;
    return () => {
      radarRef.current = null;
    };
  }, [world]);

  useEffect(() => {
    const radar = radarRef.current;
    if (!radar) return;
    radar.draw({
      telemetry,
      night,
      view: view ?? null,
      ...(heroPath ? { path: heroPath } : {}),
      waypoint: waypoint ? { x: east(waypoint.point), z: south(waypoint.point) } : null,
      pois,
    });
  }, [heroPath, night, pois, telemetry, view, waypoint]);

  function placeRadarPin(clientX: number, clientY: number, rect: DOMRect, walkNow: boolean) {
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const targetPt = radarPixelToWorld(px, py, rect.width, rect.height, telemetry.x, telemetry.z);
    const tx = east(targetPt);
    const tz = south(targetPt);
    if (waypoint?.kind === "point" && Math.hypot(east(waypoint.point) - tx, south(waypoint.point)) < 3.2) {
      onSetWaypoint(null);
      return;
    }
    const act = districtAt(tx, tz);
    onSetWaypoint({
      kind: "point",
      id: `radar-${Math.round(tx)}-${Math.round(tz)}`,
      act,
      label: `${districtMeta(act).shortName}路标`,
      point: targetPt,
    });
    if (walkNow) onWalkTo?.(targetPt);
  }

  return (
    <nav className="town-minimap-shell" aria-label="角落像素雷达与园区定位" data-testid="town-minimap">
      <button
        type="button"
        className="town-minimap-radar"
        aria-label="展开手绘园区大地图（快捷键 M，右键打点设路标）"
        title="点击展开手绘园区大地图 (M) · 右键或 Alt+点击快速设路标"
        onClick={(e) => {
          if (e.altKey) {
            placeRadarPin(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), e.shiftKey);
            return;
          }
          onOpenWorldMap(false);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          placeRadarPin(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), e.shiftKey);
        }}
      >
        <canvas ref={canvasRef} width={CANVAS_W} height={CANVAS_H} />
        <span className="town-minimap-compass">N</span>
        <kbd className="town-minimap-key">M</kbd>
      </button>
      <div className="town-minimap-footer">
        <button
          type="button"
          className="town-minimap-district"
          title={`${district.rpgTitle} · 点击展开大地图`}
          onClick={() => onOpenWorldMap(false)}
        >
          <Compass size={13} />
          <span>
            0{telemetry.act} {district.shortName}
          </span>
        </button>
        <button
          type="button"
          className="town-minimap-icon-btn"
          aria-label="在园区大地图中搜索节点"
          title="搜索 40 院与 206 篇知识节点"
          onClick={() => onOpenWorldMap(true)}
        >
          <Search size={13} />
        </button>
        <button
          type="button"
          className="town-minimap-icon-btn"
          aria-label="打开全园手绘大地图"
          title="打开全园手绘大地图 (M)"
          onClick={() => onOpenWorldMap(false)}
        >
          <MapIcon size={13} />
        </button>
      </div>
    </nav>
  );
}
