import { Navigation, X, Zap } from "lucide-react";
import { useEffect } from "react";
import { actNames } from "../../content/town/courts";
import type { WaypointTarget } from "../../sim/town/districts";
import { crowDistanceMetres, walkDistanceMetres } from "../../sim/town/signposts";
import { type Point, projected, type World } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";

export interface WaypointIndicatorProps {
  waypoint: WaypointTarget | null;
  view: View | null;
  world?: World | null;
  heroPoint: Point;
  dockSide?: "left" | "right";
  onFastTravel: (target: WaypointTarget) => void;
  onClear: () => void;
  onArrive?: (target: WaypointTarget) => void;
}

const ARRIVAL_RADIUS_M = 2.2;

export function WaypointIndicator({
  waypoint,
  view,
  world,
  heroPoint,
  dockSide,
  onFastTravel,
  onClear,
  onArrive,
}: WaypointIndicatorProps) {
  const crowDist = waypoint ? crowDistanceMetres(heroPoint, waypoint.point) : Infinity;

  useEffect(() => {
    if (!waypoint || crowDist > ARRIVAL_RADIUS_M) return;
    if (onArrive) onArrive(waypoint);
    else onClear();
  }, [crowDist, onArrive, onClear, waypoint]);

  if (!waypoint || !view || crowDist <= ARRIVAL_RADIUS_M) return null;

  const projTarget = projected(waypoint.point);
  const screenX = (projTarget.x - view.x) * view.z;
  const screenY = (projTarget.y - view.y) * view.z;

  const minX = dockSide === "left" ? 390 : 96;
  const maxX = dockSide === "right" ? Math.max(minX + 60, view.w - 390) : view.w - 96;
  const minY = 64;
  const maxY = view.h - 76;

  // Avoid overlapping the top-left minimap radar box (200x168).
  const inMinimapCorner = screenX < 218 && screenY < 184;
  const inside = !inMinimapCorner && screenX >= minX && screenX <= maxX && screenY >= minY && screenY <= maxY;

  let badgeX = screenX;
  let badgeY = Math.max(minY, screenY - 36);
  let angleDeg = 90;

  if (!inside) {
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const dx = screenX - cx;
    const dy = screenY - cy;
    const rad = Math.atan2(dy, dx);
    angleDeg = (rad * 180) / Math.PI;
    const halfW = Math.max(40, (maxX - minX) * 0.5);
    const halfH = Math.max(40, (maxY - minY) * 0.5);
    const scale = 1 / Math.max(Math.abs(Math.cos(rad)) / halfW, Math.abs(Math.sin(rad)) / halfH, 1e-4);
    badgeX = cx + Math.cos(rad) * scale;
    badgeY = cy + Math.sin(rad) * scale;
    if (badgeX < 224 && badgeY < 184) {
      badgeY = 186;
    }
  }

  const walkDist = walkDistanceMetres(world, heroPoint, waypoint.point);
  const title = waypoint.label ?? `0${waypoint.act} ${actNames[waypoint.act - 1]}`;

  return (
    <div
      className="town-waypoint-indicator"
      data-testid="waypoint-indicator"
      data-offscreen={!inside || undefined}
      role="status"
      aria-label={`目标指引 ${title}，距离 ${walkDist} 米`}
      style={{
        left: `${Math.round(badgeX)}px`,
        top: `${Math.round(badgeY)}px`,
      }}
    >
      <Navigation
        size={13}
        style={{
          color: "#e04f26",
          transform: `rotate(${Math.round(angleDeg + 45)}deg)`,
          flex: "none",
        }}
      />
      <span>{title}</span>
      <output>{walkDist}m</output>
      <button
        type="button"
        title="驿站快传直达此处"
        aria-label={`快传至 ${title}`}
        onClick={() => onFastTravel(waypoint)}
      >
        <Zap size={11} />
        快传
      </button>
      <button type="button" title="清除追踪路标" aria-label="清除追踪路标" onClick={onClear}>
        <X size={12} />
      </button>
    </div>
  );
}
