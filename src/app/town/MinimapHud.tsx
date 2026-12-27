import { Compass, Map as MapIcon, Search } from "lucide-react";
import { districtMeta, mapUvToWorld, worldMapAssetUrl, worldToMapUv } from "../../content/town/atlasMap";
import { districtAt, type HeroTelemetry, type WaypointTarget } from "../../sim/town/districts";
import { east, type Point, south, type World } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";

export interface MinimapHudProps {
  world?: World | null;
  telemetry: HeroTelemetry;
  view?: View | null;
  night: boolean;
  activeChapter?: number;
  heroPath?: readonly Point[];
  visitedActs: readonly number[];
  waypoint: WaypointTarget | null;
  onOpenWorldMap: (focusSearch?: boolean) => void;
  onSetWaypoint: (target: WaypointTarget | null) => void;
  onWalkTo?: (point: Point) => void;
}

const MINIMAP_ZOOM = 3.4;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function MinimapHud({
  telemetry,
  night,
  waypoint,
  onOpenWorldMap,
  onSetWaypoint,
  onWalkTo,
}: MinimapHudProps) {
  const district = districtMeta(telemetry.act);
  const heroUv = worldToMapUv(telemetry.x, telemetry.z);
  const halfSpan = 0.5 / MINIMAP_ZOOM;
  const centerU = clamp(heroUv.u, halfSpan, 1 - halfSpan);
  const centerV = clamp(heroUv.v, halfSpan, 1 - halfSpan);

  const imgLeftPct = (0.5 - centerU * MINIMAP_ZOOM) * 100;
  const imgTopPct = (0.5 - centerV * MINIMAP_ZOOM) * 100;
  const heroPctX = clamp((0.5 + (heroUv.u - centerU) * MINIMAP_ZOOM) * 100, 6, 94);
  const heroPctY = clamp((0.5 + (heroUv.v - centerV) * MINIMAP_ZOOM) * 100, 8, 92);

  const wpUv = waypoint ? worldToMapUv(east(waypoint.point), south(waypoint.point)) : null;
  const wpRawX = wpUv ? (0.5 + (wpUv.u - centerU) * MINIMAP_ZOOM) * 100 : null;
  const wpRawY = wpUv ? (0.5 + (wpUv.v - centerV) * MINIMAP_ZOOM) * 100 : null;
  const wpPctX = wpRawX !== null ? clamp(wpRawX, 6, 94) : null;
  const wpPctY = wpRawY !== null ? clamp(wpRawY, 8, 92) : null;

  function placeThumbPin(clientX: number, clientY: number, rect: DOMRect, walkNow: boolean) {
    const relX = (clientX - rect.left) / Math.max(1, rect.width);
    const relY = (clientY - rect.top) / Math.max(1, rect.height);
    const targetU = clamp(centerU + (relX - 0.5) / MINIMAP_ZOOM, 0.02, 0.98);
    const targetV = clamp(centerV + (relY - 0.5) / MINIMAP_ZOOM, 0.02, 0.98);
    const targetPt = mapUvToWorld(targetU, targetV);
    const tx = east(targetPt);
    const tz = south(targetPt);
    if (
      waypoint?.kind === "point" &&
      Math.hypot(east(waypoint.point) - tx, south(waypoint.point) - tz) < 3.2
    ) {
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
    <nav
      className="town-minimap-shell"
      data-night={night || undefined}
      aria-label="实景像素缩略小地图与园区定位"
      data-testid="town-minimap"
    >
      <button
        type="button"
        className="town-minimap-radar"
        aria-label="展开手绘园区大地图（快捷键 M，右键打点设路标）"
        title="点击展开 1:1 实景园区大地图 (M) · 右键或 Alt+点击快速设路标"
        onClick={(e) => {
          if (e.altKey) {
            placeThumbPin(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), e.shiftKey);
            return;
          }
          onOpenWorldMap(false);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          placeThumbPin(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), e.shiftKey);
        }}
      >
        <img
          className="town-minimap-photo"
          src={worldMapAssetUrl()}
          alt=""
          aria-hidden="true"
          draggable={false}
          style={{
            width: `${MINIMAP_ZOOM * 100}%`,
            height: `${MINIMAP_ZOOM * 100}%`,
            left: `${imgLeftPct.toFixed(2)}%`,
            top: `${imgTopPct.toFixed(2)}%`,
          }}
        />
        {wpPctX !== null && wpPctY !== null && (
          <svg
            className="town-minimap-vector"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <line
              x1={heroPctX}
              y1={heroPctY}
              x2={wpPctX}
              y2={wpPctY}
              stroke="#f6cb6d"
              strokeWidth="1.8"
              strokeDasharray="3.2 2.4"
              strokeOpacity="0.92"
            />
          </svg>
        )}
        {wpPctX !== null && wpPctY !== null && (
          <span
            className="town-minimap-waypoint"
            aria-hidden="true"
            style={{ left: `${wpPctX.toFixed(2)}%`, top: `${wpPctY.toFixed(2)}%` }}
          />
        )}
        <span
          className="town-minimap-hero"
          aria-hidden="true"
          style={{ left: `${heroPctX.toFixed(2)}%`, top: `${heroPctY.toFixed(2)}%` }}
        />
        <span className="town-minimap-compass" aria-hidden="true">
          N
        </span>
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
          title="搜索 40 院与 202 篇知识节点"
          onClick={() => onOpenWorldMap(true)}
        >
          <Search size={13} />
        </button>
        <button
          type="button"
          className="town-minimap-map-btn"
          aria-label="打开全园手绘大地图"
          title="展开 1:1 实景大地图 (M)"
          onClick={() => onOpenWorldMap(false)}
        >
          <MapIcon size={12} />
          <span>M 地图</span>
        </button>
      </div>
    </nav>
  );
}
