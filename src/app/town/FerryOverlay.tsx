import { Anchor, Bell, Lock, Map as MapIcon, Ship, SkipForward, X } from "lucide-react";
import { WAYPOINT_PINS } from "../../content/town/atlasMap";
import { actNames } from "../../content/town/courts";
import type { HeroTelemetry } from "../../sim/town/districts";
import { INITIAL_PROGRESSION, isActUnlocked, type ProgressionState } from "../../sim/town/progression";
import { connectedFerryRoutes, type WaypointId, type WaypointNode } from "../../sim/town/waypoints";

export interface ActiveFerryCruise {
  from: WaypointNode | null;
  to: WaypointNode;
  mode: "boat" | "bell";
  progress: number;
}

export interface FerryOverlayProps {
  telemetry: HeroTelemetry;
  openPierId: WaypointId | null;
  ridingRoute: ActiveFerryCruise | null;
  progression?: ProgressionState;
  onLockedTarget?: (act: number) => void;
  onOpenPier: (pierId: WaypointId | null) => void;
  onDepart: (fromId: WaypointId, toId: WaypointId) => void;
  onSkipRide: () => void;
  onOpenWorldMap: () => void;
}

const PIN_BY_ID = new Map(WAYPOINT_PINS.map((p) => [p.id, p]));

export function FerryOverlay({
  telemetry,
  openPierId,
  ridingRoute,
  progression = INITIAL_PROGRESSION,
  onLockedTarget,
  onOpenPier,
  onDepart,
  onSkipRide,
  onOpenWorldMap,
}: FerryOverlayProps) {
  if (ridingRoute) {
    const destMeta = PIN_BY_ID.get(ridingRoute.to.id);
    return (
      <button
        type="button"
        className="town-ferry-prompt"
        data-testid="ferry-cruise-bar"
        onClick={onSkipRide}
        aria-label="跳过航行立即靠岸"
      >
        <Ship size={15} />
        <span>
          {ridingRoute.mode === "boat" ? "正在沿溪摆渡至" : "驿钟传响前往"}「
          {destMeta?.name ?? ridingRoute.to.id}」
        </span>
        <SkipForward size={14} />
        <kbd>Space</kbd>
      </button>
    );
  }

  if (openPierId) {
    const current = PIN_BY_ID.get(openPierId);
    const directIds = new Set(connectedFerryRoutes(openPierId).map((r) => r.to));
    const riverTargets = WAYPOINT_PINS.filter((p) => directIds.has(p.id));
    const bellTargets = WAYPOINT_PINS.filter(
      (p) => p.id !== openPierId && !directIds.has(p.id) && p.id !== "W8b",
    );

    return (
      <section
        className="town-ferry-menu"
        aria-label={`${current?.name ?? "溪谷渡口"}摆渡航线单`}
        data-testid="ferry-route-menu"
      >
        <header>
          <span>
            <Anchor size={14} style={{ display: "inline", verticalAlign: "-2px", marginRight: 6 }} />
            {current?.name ?? openPierId}
          </span>
          <button
            type="button"
            aria-label="收起渡口菜单"
            onClick={() => onOpenPier(null)}
            style={{ background: "none", border: 0, cursor: "pointer", color: "inherit" }}
          >
            <X size={16} />
          </button>
        </header>
        <div className="town-ferry-routes">
          {riverTargets.map((target) => {
            const locked = !isActUnlocked(progression, target.act);
            return (
              <button
                key={target.id}
                type="button"
                data-locked={locked || undefined}
                aria-disabled={locked || undefined}
                onClick={() => {
                  if (locked) {
                    onLockedTarget?.(target.act);
                    return;
                  }
                  onDepart(openPierId, target.id);
                }}
              >
                <span>
                  {locked ? (
                    <Lock size={13} style={{ display: "inline", verticalAlign: "-2px", marginRight: 5 }} />
                  ) : (
                    <Ship size={13} style={{ display: "inline", verticalAlign: "-2px", marginRight: 5 }} />
                  )}
                  {locked ? `待解锁 · ${target.name}` : `乘船直航 · ${target.name}`}
                </span>
                <small>{locked ? "☁️🔒 待解锁" : `0${target.act} ${actNames[target.act - 1]}`}</small>
              </button>
            );
          })}
          {bellTargets.slice(0, 4).map((target) => {
            const locked = !isActUnlocked(progression, target.act);
            return (
              <button
                key={target.id}
                type="button"
                data-locked={locked || undefined}
                aria-disabled={locked || undefined}
                onClick={() => {
                  if (locked) {
                    onLockedTarget?.(target.act);
                    return;
                  }
                  onDepart(openPierId, target.id);
                }}
              >
                <span>
                  {locked ? (
                    <Lock size={13} style={{ display: "inline", verticalAlign: "-2px", marginRight: 5 }} />
                  ) : (
                    <Bell size={13} style={{ display: "inline", verticalAlign: "-2px", marginRight: 5 }} />
                  )}
                  {locked ? `待解锁 · ${target.name}` : `驿钟快传 · ${target.name}`}
                </span>
                <small>{locked ? "☁️🔒 待解锁" : `0${target.act} ${actNames[target.act - 1]}`}</small>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              onOpenPier(null);
              onOpenWorldMap();
            }}
          >
            <span>
              <MapIcon size={13} style={{ display: "inline", verticalAlign: "-2px", marginRight: 5 }} />
              展开八大园区手绘全图选点
            </span>
            <kbd>M</kbd>
          </button>
        </div>
      </section>
    );
  }

  if (!telemetry.nearPierId) return null;
  const nearMeta = PIN_BY_ID.get(telemetry.nearPierId);
  return (
    <button
      type="button"
      className="town-ferry-prompt"
      data-testid="ferry-proximity-prompt"
      onClick={() => onOpenPier(telemetry.nearPierId)}
    >
      <Anchor size={15} />
      <span>{nearMeta?.name ?? telemetry.nearPierId} · 乘船摆渡 / 驿站快传</span>
      <kbd>E</kbd>
    </button>
  );
}
