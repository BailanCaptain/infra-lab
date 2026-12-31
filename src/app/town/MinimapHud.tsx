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

export const MINIMAP_ZOOM = 3.2;
const NOOP_SUBSCRIBE = () => () => {};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeRadarLayout(x: number, z: number, waypoint: WaypointTarget | null) {
  const heroUv = worldToMapUv(x, z);
  const halfSpan = 0.5 / MINIMAP_ZOOM;
  const centerU = clamp(heroUv.u, halfSpan, 1 - halfSpan);
  const centerV = clamp(heroUv.v, halfSpan, 1 - halfSpan);
  // translate3d(%) is relative to the art layer's own MINIMAP_ZOOM× dimensions.
  const imgTxPct = (halfSpan - centerU) * 100;
  const imgTyPct = (halfSpan - centerV) * 100;
  const heroPctX = clamp((0.5 + (heroUv.u - centerU) * MINIMAP_ZOOM) * 100, 6, 94);
  const heroPctY = clamp((0.5 + (heroUv.v - centerV) * MINIMAP_ZOOM) * 100, 8, 92);
  const wpUv = waypoint ? worldToMapUv(east(waypoint.point), south(waypoint.point)) : null;
  const wpPctX = wpUv ? clamp((0.5 + (wpUv.u - centerU) * MINIMAP_ZOOM) * 100, 6, 94) : null;
  const wpPctY = wpUv ? clamp((0.5 + (wpUv.v - centerV) * MINIMAP_ZOOM) * 100, 8, 92) : null;
  return { centerU, centerV, imgTxPct, imgTyPct, heroPctX, heroPctY, wpPctX, wpPctY };
}

/**
 * Pure helper powering the live MinimapHud camera viewport box on the 53° orthographic
 * world-map-v2.webp plane. Returns `null` when camera is centered near the hero (`<= 1.8m`).
 */
export function computeMinimapCameraBox(
  v: View,
  heroX: number,
  heroZ: number,
): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly centerX: number;
  readonly centerProjY: number;
  readonly spanXMetres: number;
  readonly spanProjYMetres: number;
} | null {
  if (!v || v.z <= 0) return null;
  const projX = east({ x: v.x + v.w / (2 * v.z), y: v.y + v.h / (2 * v.z) });
  const projY = south({ x: v.x + v.w / (2 * v.z), y: v.y + v.h / (2 * v.z) });
  const heroUv = worldToMapUv(heroX, heroZ);
  const camU = 0.5 + projX / WORLD_MAP_SPAN_X;
  const camV = 0.5 + projY / WORLD_MAP_SPAN_Y;
  if (Math.hypot((camU - heroUv.u) * WORLD_MAP_SPAN_X, (camV - heroUv.v) * WORLD_MAP_SPAN_Y) <= 1.8) {
    return null;
  }
  const spanXMetres = v.w / (v.z * UNIT);
  const spanProjYMetres = v.h / (v.z * UNIT);
  const boxW = (spanXMetres / WORLD_MAP_SPAN_X) * WORLD_MAP_WIDTH;
  const boxH = (spanProjYMetres / WORLD_MAP_SPAN_Y) * WORLD_MAP_HEIGHT;
  return {
    x: camU * WORLD_MAP_WIDTH - boxW * 0.5,
    y: camV * WORLD_MAP_HEIGHT - boxH * 0.5,
    width: Math.max(24, boxW),
    height: Math.max(16, boxH),
    centerX: projX,
    centerProjY: projY,
    spanXMetres,
    spanProjYMetres,
  };
}

/**
 * Pure helper converting normalized radar click coordinates `[0..1, 0..1]` around `(heroX, heroZ)`
 * into a world `Point`, matching MinimapHud right-click / Alt+click waypoint placement.
 */
export function minimapClientToWorld(relX: number, relY: number, heroX: number, heroZ: number): Point {
  const { centerU, centerV } = computeRadarLayout(heroX, heroZ, null);
  const targetU = clamp(centerU + (relX - 0.5) / MINIMAP_ZOOM, 0.02, 0.98);
  const targetV = clamp(centerV + (relY - 0.5) / MINIMAP_ZOOM, 0.02, 0.98);
  return mapUvToWorld(targetU, targetV);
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
  const radarRef = useRef<HTMLButtonElement>(null);
  const radarSizeRef = useRef({ w: 216, h: 122 });
  const stageRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLSpanElement>(null);
  const wpRef = useRef<HTMLSpanElement>(null);
  const lineRef = useRef<SVGLineElement>(null);
  const camBoxRef = useRef<SVGRectElement>(null);
  const lastTransformKeyRef = useRef("");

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
    lastTransformKeyRef.current = "";
    const syncDom = () => {
      const p = overridePosition ?? liveStore?.getTelemetry() ?? telemetry;
      if (!p) return;
      const layout = computeRadarLayout(p.x, p.z, waypoint);
      const { w, h } = radarSizeRef.current;
      const heroX = (layout.heroPctX / 100) * w;
      const heroY = (layout.heroPctY / 100) * h;
      const wpX = layout.wpPctX !== null ? (layout.wpPctX / 100) * w : null;
      const wpY = layout.wpPctY !== null ? (layout.wpPctY / 100) * h : null;
      const v = liveStore ? liveStore.getView() : view;
      const key = `${layout.imgTxPct.toFixed(2)},${layout.imgTyPct.toFixed(2)}|${heroX.toFixed(1)},${heroY.toFixed(1)}|${wpX?.toFixed(1) ?? ""},${wpY?.toFixed(1) ?? ""}|${v ? `${Math.round(v.x)},${Math.round(v.y)},${v.z.toFixed(3)}` : ""}`;
      if (key === lastTransformKeyRef.current) return;
      lastTransformKeyRef.current = key;

      if (stageRef.current) {
        stageRef.current.style.transform = `translate3d(${layout.imgTxPct.toFixed(3)}%, ${layout.imgTyPct.toFixed(3)}%, 0)`;
      }
      if (heroRef.current) {
        heroRef.current.style.transform = `translate3d(${heroX.toFixed(1)}px, ${heroY.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
      if (wpRef.current && wpX !== null && wpY !== null) {
        wpRef.current.style.transform = `translate3d(${wpX.toFixed(1)}px, ${wpY.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
      if (lineRef.current && layout.wpPctX !== null && layout.wpPctY !== null) {
        lineRef.current.setAttribute("x1", layout.heroPctX.toFixed(2));
        lineRef.current.setAttribute("y1", layout.heroPctY.toFixed(2));
        lineRef.current.setAttribute("x2", layout.wpPctX.toFixed(2));
        lineRef.current.setAttribute("y2", layout.wpPctY.toFixed(2));
      }
      if (camBoxRef.current) {
        const camBox = v ? computeMinimapCameraBox(v, p.x, p.z) : null;
        if (camBox) {
          camBoxRef.current.setAttribute("x", camBox.x.toFixed(1));
          camBoxRef.current.setAttribute("y", camBox.y.toFixed(1));
          camBoxRef.current.setAttribute("width", camBox.width.toFixed(1));
          camBoxRef.current.setAttribute("height", camBox.height.toFixed(1));
          camBoxRef.current.style.display = "block";
        } else {
          camBoxRef.current.style.display = "none";
        }
      }
    };
    const radarEl = radarRef.current;
    const ro =
      radarEl && typeof ResizeObserver === "function"
        ? new ResizeObserver((entries) => {
            const box = entries[0]?.contentRect;
            if (!box || box.width <= 0 || box.height <= 0) return;
            radarSizeRef.current = { w: box.width, h: box.height };
            lastTransformKeyRef.current = "";
            syncDom();
          })
        : null;
    if (radarEl && ro) ro.observe(radarEl);
    syncDom();
    if (!liveStore) {
      return () => {
        ro?.disconnect();
      };
    }
    // Simulation and camera publish synchronously in one tick. Flush their
    // final values before paint, without adding another animation frame.
    let queued = false;
    const schedule = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        if (!queued) return;
        queued = false;
        syncDom();
      });
    };
    const offT = liveStore.subscribeTelemetry(schedule);
    const offV = liveStore.subscribeView(schedule);
    return () => {
      queued = false;
      ro?.disconnect();
      offT();
      offV();
    };
  }, [liveStore, overridePosition, telemetry, view, waypoint]);

  function placeThumbPin(clientX: number, clientY: number, rect: DOMRect, walkNow: boolean) {
    const p = currentPos();
    const relX = (clientX - rect.left) / Math.max(1, rect.width);
    const relY = (clientY - rect.top) / Math.max(1, rect.height);
    const targetPt = minimapClientToWorld(relX, relY, p.x, p.z);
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
        ref={radarRef}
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
            transform: `translate3d(${initialLayout.imgTxPct.toFixed(3)}%, ${initialLayout.imgTyPct.toFixed(3)}%, 0)`,
          }}
        >
          <img
            className="town-minimap-photo"
            src={worldMapAssetUrl()}
            alt=""
            draggable={false}
            decoding="async"
            fetchPriority="low"
          />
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
          <span ref={wpRef} className="town-minimap-waypoint" aria-hidden="true" />
        )}
        <span ref={heroRef} className="town-minimap-hero" aria-hidden="true" />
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
