import { Navigation, X, Zap } from "lucide-react";
import { useEffect } from "react";
import { actNames } from "../../content/town/courts";
import type { ActId, WaypointTarget } from "../../sim/town/districts";
import { crowDistanceMetres, walkDistanceMetres } from "../../sim/town/signposts";
import { type Point, projected, type World } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";

export interface WaypointIndicatorProps {
  waypoint: WaypointTarget | null;
  view: View | null;
  world?: World | null;
  heroPoint: Point;
  maxUnlockedAct?: ActId | undefined;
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
  maxUnlockedAct,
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

  const minX = dockSide === "left" ? 390 : 210;
  const maxX = dockSide === "right" ? Math.max(minX + 80, view.w - 430) : Math.max(minX + 80, view.w - 310);
  const inside = screenX >= minX && screenX <= maxX && screenY >= 64 && screenY <= view.h - 110;

  // Dock cleanly along the top edge as a compact walnut-brass compass bar (never floating over the river).
  const cx = (minX + maxX) * 0.5;
  const cy = view.h * 0.5;
  const rad = Math.atan2(screenY - cy, screenX - cx);
  const angleDeg = (rad * 180) / Math.PI;
  const walkDist = walkDistanceMetres(world, heroPoint, waypoint.point, maxUnlockedAct);
  const title = waypoint.label ?? `0${waypoint.act} ${actNames[waypoint.act - 1]}`;

  return (
    <div
      className="town-waypoint-indicator"
      data-testid="waypoint-indicator"
      data-offscreen={!inside || undefined}
      role="status"
      aria-label={`目标指引 ${title}，距离 ${walkDist} 米`}
      style={{
        left: `${Math.round(cx)}px`,
        top: "18px",
      }}
    >
      <Navigation
        size={13}
        className="town-waypoint-arrow"
        style={{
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
