import { Navigation, X, Zap } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { actNames } from "../../content/town/courts";
import type { ActId, WaypointTarget } from "../../sim/town/districts";
import { crowDistanceMetres } from "../../sim/town/signposts";
import { type Point, projected, type World } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";
import { cachedWalkDistanceMetres, type TownLiveStore } from "./liveStore";
import type { Tour } from "./tour";

export interface WaypointIndicatorProps {
  waypoint: WaypointTarget | null;
  view?: View | null;
  tour?: Tour;
  liveStore?: TownLiveStore;
  world?: World | null;
  heroPoint?: Point;
  maxUnlockedAct?: ActId | undefined;
  dockSide?: "left" | "right";
  onFastTravel: (target: WaypointTarget) => void;
  onClear: () => void;
  onArrive?: (target: WaypointTarget) => void;
}

const ARRIVAL_RADIUS_M = 2.2;
const NOOP_SUBSCRIBE = () => () => {};

function computeCompassLayout(targetPoint: Point, view: View, dockSide?: "left" | "right") {
  const projTarget = projected(targetPoint);
  const screenX = (projTarget.x - view.x) * view.z;
  const screenY = (projTarget.y - view.y) * view.z;
  const minX = dockSide === "left" ? 390 : 210;
  const maxX = dockSide === "right" ? Math.max(minX + 80, view.w - 430) : Math.max(minX + 80, view.w - 310);
  const inside = screenX >= minX && screenX <= maxX && screenY >= 64 && screenY <= view.h - 110;
  const cx = (minX + maxX) * 0.5;
  const cy = view.h * 0.5;
  const angleDeg = (Math.atan2(screenY - cy, screenX - cx) * 180) / Math.PI;
  return { cx: Math.round(cx), inside, angleDeg: Math.round(angleDeg + 45) };
}

export function WaypointIndicator({
  waypoint,
  view,
  tour,
  liveStore,
  world,
  heroPoint,
  maxUnlockedAct,
  dockSide,
  onFastTravel,
  onClear,
  onArrive,
}: WaypointIndicatorProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const arrowRef = useRef<SVGSVGElement>(null);

  // Only subscribe to quantized 0.5 m hero movement when a manual waypoint is pinned.
  useSyncExternalStore(
    waypoint && liveStore ? liveStore.subscribeCell : NOOP_SUBSCRIBE,
    () => (waypoint && liveStore ? liveStore.getHeroCellKey() : ""),
    () => "",
  );

  // Arrival detection via store telemetry listener (zero 60fps React re-renders).
  useEffect(() => {
    if (!waypoint) return;
    const checkArrival = () => {
      const pt = liveStore ? liveStore.getTelemetry().worldPoint : heroPoint;
      if (!pt) return;
      if (crowDistanceMetres(pt, waypoint.point) <= ARRIVAL_RADIUS_M) {
        if (onArrive) onArrive(waypoint);
        else onClear();
      }
    };
    checkArrival();
    if (!liveStore) return;
    return liveStore.subscribeTelemetry(checkArrival);
  }, [heroPoint, liveStore, onArrive, onClear, waypoint]);

  // Imperatively update docked compass center & arrow bearing on camera pan/zoom.
  useLayoutEffect(() => {
    if (!waypoint || !tour) return;
    const place = (v: View) => {
      const layout = computeCompassLayout(waypoint.point, v, dockSide);
      if (boxRef.current) {
        boxRef.current.style.left = `${layout.cx}px`;
        if (layout.inside) delete boxRef.current.dataset.offscreen;
        else boxRef.current.dataset.offscreen = "true";
      }
      if (arrowRef.current) {
        arrowRef.current.style.transform = `rotate(${layout.angleDeg}deg)`;
      }
    };
    return tour.attach(place);
  }, [dockSide, tour, waypoint]);

  if (!waypoint) return null;

  const liveHeroPoint = liveStore ? liveStore.getTelemetry().worldPoint : heroPoint;
  const activeView = view ?? tour?.projection?.view ?? liveStore?.getView() ?? null;
  if (!liveHeroPoint || !activeView) return null;
  if (crowDistanceMetres(liveHeroPoint, waypoint.point) <= ARRIVAL_RADIUS_M) return null;

  const layout = computeCompassLayout(waypoint.point, activeView, dockSide);
  const walkDist = cachedWalkDistanceMetres(world, liveHeroPoint, waypoint.point, maxUnlockedAct);
  const title = waypoint.label ?? `0${waypoint.act} ${actNames[waypoint.act - 1]}`;

  return (
    <div
      ref={boxRef}
      className="town-waypoint-indicator"
      data-testid="waypoint-indicator"
      data-offscreen={!layout.inside || undefined}
      role="status"
      aria-label={`目标指引 ${title}，距离 ${walkDist} 米`}
      style={{
        left: `${layout.cx}px`,
        top: "18px",
      }}
    >
      <Navigation
        ref={arrowRef}
        size={13}
        className="town-waypoint-arrow"
        style={{
          transform: `rotate(${layout.angleDeg}deg)`,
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
