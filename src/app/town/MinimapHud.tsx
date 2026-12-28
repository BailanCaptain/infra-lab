import { Compass, Search } from "lucide-react";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import {
  districtMeta,
  mapUvToWorld,
  SEQUENTIAL_SPINE_SVG_PATH,
  WORLD_MAP_HEIGHT,
  WORLD_MAP_SPAN_X,
  WORLD_MAP_SPAN_Y,
  WORLD_MAP_WIDTH,
  worldMapAssetUrl,
  worldToMapUv,
} from "../../content/town/atlasMap";
import { sites } from "../../content/town/catalogue";
import { type ActId, districtAt, type HeroTelemetry, type WaypointTarget } from "../../sim/town/districts";
import { ACT_ENCLAVES } from "../../sim/town/enclaves";
import { east, type Point, south, UNIT, type World } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";
import type { TownLiveStore } from "./liveStore";

export interface MinimapHudProps {
  world?: World | null;
  telemetry?: HeroTelemetry;
  liveStore?: TownLiveStore;
  overridePosition?: { x: number; z: number; act: ActId } | null;
  view?: View | null;
  night: boolean;
  activeChapter?: number;
  heroPath?: readonly Point[];
  visitedActs: readonly number[];
  waypoint: WaypointTarget | null;
  onOpenWorldMap: (focusSearch?: boolean) => void;
  onPrefetchWorldMap?: () => void;
  onSetWaypoint: (target: WaypointTarget | null) => void;
  onWalkTo?: (point: Point) => void;
}

const MINIMAP_ZOOM = 3.2;
const NOOP_SUBSCRIBE = () => () => {};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeRadarLayout(x: number, z: number, waypoint: WaypointTarget | null) {
  const heroUv = worldToMapUv(x, z);
  const halfSpan = 0.5 / MINIMAP_ZOOM;
  const centerU = clamp(heroUv.u, halfSpan, 1 - halfSpan);
  const centerV = clamp(heroUv.v, halfSpan, 1 - halfSpan);
  const imgLeftPct = (0.5 - centerU * MINIMAP_ZOOM) * 100;
  const imgTopPct = (0.5 - centerV * MINIMAP_ZOOM) * 100;
  const heroPctX = clamp((0.5 + (heroUv.u - centerU) * MINIMAP_ZOOM) * 100, 6, 94);
  const heroPctY = clamp((0.5 + (heroUv.v - centerV) * MINIMAP_ZOOM) * 100, 8, 92);
  const wpUv = waypoint ? worldToMapUv(east(waypoint.point), south(waypoint.point)) : null;
  const wpPctX = wpUv ? clamp((0.5 + (wpUv.u - centerU) * MINIMAP_ZOOM) * 100, 6, 94) : null;
  const wpPctY = wpUv ? clamp((0.5 + (wpUv.v - centerV) * MINIMAP_ZOOM) * 100, 8, 92) : null;
  return { centerU, centerV, imgLeftPct, imgTopPct, heroPctX, heroPctY, wpPctX, wpPctY };
}

export function MinimapHud({
  telemetry,
  liveStore,
  overridePosition = null,
  view = null,
  night,
  waypoint,
  onOpenWorldMap,
  onPrefetchWorldMap,
  onSetWaypoint,
  onWalkTo,
}: MinimapHudProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLSpanElement>(null);
  const wpRef = useRef<HTMLSpanElement>(null);
  const lineRef = useRef<SVGLineElement>(null);
  const camBoxRef = useRef<SVGRectElement>(null);

  const liveAct = useSyncExternalStore(
    liveStore ? liveStore.subscribeDiscrete : NOOP_SUBSCRIBE,
    () => (liveStore ? liveStore.getDiscrete().act : (telemetry?.act ?? 1)),
    () => (liveStore ? liveStore.getDiscrete().act : (telemetry?.act ?? 1)),
  );

  const activeAct = overridePosition?.act ?? liveAct;
  const district = districtMeta(activeAct);
  const enclaveName = ACT_ENCLAVES[activeAct - 1]?.name ?? district.shortName;

  const currentPos = () => {
    if (overridePosition) return overridePosition;
    const t = liveStore ? liveStore.getTelemetry() : telemetry;
    return { x: t?.x ?? 0, z: t?.z ?? 0 };
  };

  const pos = currentPos();
  const initialLayout = computeRadarLayout(pos.x, pos.z, waypoint);

  useLayoutEffect(() => {
    const syncDom = () => {
      const p = overridePosition ?? liveStore?.getTelemetry() ?? telemetry;
      if (!p) return;
      const layout = computeRadarLayout(p.x, p.z, waypoint);
      if (stageRef.current) {
        stageRef.current.style.left = `${layout.imgLeftPct.toFixed(2)}%`;
        stageRef.current.style.top = `${layout.imgTopPct.toFixed(2)}%`;
      }
      if (heroRef.current) {
        heroRef.current.style.left = `${layout.heroPctX.toFixed(2)}%`;
        heroRef.current.style.top = `${layout.heroPctY.toFixed(2)}%`;
      }
      if (wpRef.current && layout.wpPctX !== null && layout.wpPctY !== null) {
        wpRef.current.style.left = `${layout.wpPctX.toFixed(2)}%`;
        wpRef.current.style.top = `${layout.wpPctY.toFixed(2)}%`;
      }
      if (lineRef.current && layout.wpPctX !== null && layout.wpPctY !== null) {
        lineRef.current.setAttribute("x1", layout.heroPctX.toFixed(2));
        lineRef.current.setAttribute("y1", layout.heroPctY.toFixed(2));
        lineRef.current.setAttribute("x2", layout.wpPctX.toFixed(2));
        lineRef.current.setAttribute("y2", layout.wpPctY.toFixed(2));
      }
      if (camBoxRef.current) {
        const v = liveStore ? liveStore.getView() : view;
        if (v && v.z > 0) {
          // Both Camera.view and world-map-v2.webp live in the exact same 53° orthographic plane
          const projX = east({ x: v.x + v.w / (2 * v.z), y: v.y + v.h / (2 * v.z) });
          const projY = south({ x: v.x + v.w / (2 * v.z), y: v.y + v.h / (2 * v.z) });
          const heroUv = worldToMapUv(p.x, p.z);
          const camU = 0.5 + projX / WORLD_MAP_SPAN_X;
          const camV = 0.5 + projY / WORLD_MAP_SPAN_Y;
          if (Math.hypot((camU - heroUv.u) * WORLD_MAP_SPAN_X, (camV - heroUv.v) * WORLD_MAP_SPAN_Y) > 1.8) {
            const boxW = (v.w / (v.z * UNIT) / WORLD_MAP_SPAN_X) * WORLD_MAP_WIDTH;
            const boxH = (v.h / (v.z * UNIT) / WORLD_MAP_SPAN_Y) * WORLD_MAP_HEIGHT;
            camBoxRef.current.setAttribute("x", (camU * WORLD_MAP_WIDTH - boxW * 0.5).toFixed(1));
            camBoxRef.current.setAttribute("y", (camV * WORLD_MAP_HEIGHT - boxH * 0.5).toFixed(1));
            camBoxRef.current.setAttribute("width", Math.max(24, boxW).toFixed(1));
            camBoxRef.current.setAttribute("height", Math.max(16, boxH).toFixed(1));
            camBoxRef.current.style.display = "block";
          } else {
            camBoxRef.current.style.display = "none";
          }
        } else {
          camBoxRef.current.style.display = "none";
        }
      }
    };
    syncDom();
    if (!liveStore) return;
    const offT = liveStore.subscribeTelemetry(syncDom);
    const offV = liveStore.subscribeView(syncDom);
    return () => {
      offT();
      offV();
    };
  }, [liveStore, overridePosition, telemetry, view, waypoint]);

  function placeThumbPin(clientX: number, clientY: number, rect: DOMRect, walkNow: boolean) {
    const p = currentPos();
    const { centerU, centerV } = computeRadarLayout(p.x, p.z, waypoint);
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
    const actName = ACT_ENCLAVES[act - 1]?.name ?? districtMeta(act).shortName;
    onSetWaypoint({
      kind: "point",
      id: `radar-${Math.round(tx)}-${Math.round(tz)}`,
      act,
      label: `${actName}路标`,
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
      onPointerEnter={onPrefetchWorldMap}
      onFocus={onPrefetchWorldMap}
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
        <div
          ref={stageRef}
          className="town-minimap-art-layer"
          style={{
            width: `${MINIMAP_ZOOM * 100}%`,
            height: `${MINIMAP_ZOOM * 100}%`,
            left: `${initialLayout.imgLeftPct.toFixed(2)}%`,
            top: `${initialLayout.imgTopPct.toFixed(2)}%`,
          }}
        >
          <img className="town-minimap-photo" src={worldMapAssetUrl()} alt="" draggable={false} />
          <svg
            className="town-minimap-spine"
            viewBox={`0 0 ${WORLD_MAP_WIDTH} ${WORLD_MAP_HEIGHT}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              d={SEQUENTIAL_SPINE_SVG_PATH}
              fill="none"
              stroke="#24150a"
              strokeOpacity="0.48"
              strokeWidth="9"
              strokeLinecap="round"
            />
            <path
              d={SEQUENTIAL_SPINE_SVG_PATH}
              fill="none"
              stroke="#f7cb6a"
              strokeOpacity="0.92"
              strokeWidth="4.4"
              strokeDasharray="12 9"
              strokeLinecap="round"
            />
            <rect
              ref={camBoxRef}
              x="0"
              y="0"
              width="0"
              height="0"
              rx="6"
              fill="none"
              stroke="#fff6dc"
              strokeOpacity="0.72"
              strokeWidth="3"
              style={{ display: "none" }}
            />
          </svg>
        </div>
        {initialLayout.wpPctX !== null && initialLayout.wpPctY !== null && (
          <svg
            className="town-minimap-vector"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <line
              ref={lineRef}
              x1={initialLayout.heroPctX}
              y1={initialLayout.heroPctY}
              x2={initialLayout.wpPctX}
              y2={initialLayout.wpPctY}
              stroke="#f6cb6d"
              strokeWidth="1.8"
              strokeDasharray="3.2 2.4"
              strokeOpacity="0.94"
            />
          </svg>
        )}
        {initialLayout.wpPctX !== null && initialLayout.wpPctY !== null && (
          <span
            ref={wpRef}
            className="town-minimap-waypoint"
            aria-hidden="true"
            style={{
              left: `${initialLayout.wpPctX.toFixed(2)}%`,
              top: `${initialLayout.wpPctY.toFixed(2)}%`,
            }}
          />
        )}
        <span
          ref={heroRef}
          className="town-minimap-hero"
          aria-hidden="true"
          style={{
            left: `${initialLayout.heroPctX.toFixed(2)}%`,
            top: `${initialLayout.heroPctY.toFixed(2)}%`,
          }}
        />
        <span className="town-minimap-compass" aria-hidden="true">
          N
        </span>
        <span className="town-minimap-shortcut" aria-hidden="true">
          M
        </span>
      </button>
      <div className="town-minimap-footer">
        <button
          type="button"
          className="town-minimap-district"
          title={`${district.rpgTitle} · 点击展开大地图 (M)`}
          onClick={() => onOpenWorldMap(false)}
        >
          <Compass size={13} />
          <span>
            0{activeAct} {enclaveName}
          </span>
        </button>
        <button
          type="button"
          className="town-minimap-icon-btn"
          aria-label="在园区大地图中搜索节点"
          title={`搜索 40 院与 ${sites.length} 篇知识节点`}
          onClick={() => onOpenWorldMap(true)}
        >
          <Search size={13} />
        </button>
      </div>
    </nav>
  );
}
