import { Anchor, Bell, Lock, Map as MapIcon, Ship, SkipForward, X } from "lucide-react";
import { WAYPOINT_PINS } from "../../content/town/atlasMap";
import { actNames } from "../../content/town/courts";
import type { HeroTelemetry } from "../../sim/town/districts";
import { INITIAL_PROGRESSION, isActUnlocked, type ProgressionState } from "../../sim/town/progression";
import { resolveFerryTravel, type WaypointId, type WaypointNode } from "../../sim/town/waypoints";

export interface ActiveFerryCruise {
  from: WaypointNode | null;
  to: WaypointNode;
  mode: "boat" | "bell";
  progress?: number;
}

export interface FerryOverlayProps {
  telemetry?: HeroTelemetry;
  nearPierId?: WaypointId | null;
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
  nearPierId,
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
    const directTargets: (typeof WAYPOINT_PINS)[number][] = [];
    const relayBoatTargets: (typeof WAYPOINT_PINS)[number][] = [];
    const bellTargets: (typeof WAYPOINT_PINS)[number][] = [];
    for (const pin of WAYPOINT_PINS) {
      if (pin.id === openPierId) continue;
      const plan = resolveFerryTravel(openPierId, pin.id);
      if (plan.mode === "boat" && plan.hops === 1) {
        directTargets.push(pin);
      } else if (pin.id !== "W8b") {
        // Only show lighthouse spur quay W8b when reachable via direct 1-hop harbor leg.
        if (plan.mode === "boat") {
          relayBoatTargets.push(pin);
        } else {
          bellTargets.push(pin);
        }
      }
    }
    const secondaryTargets = [
      ...relayBoatTargets.map((target) => ({ target, kind: "relay" as const })),
      ...bellTargets.map((target) => ({ target, kind: "bell" as const })),
    ].slice(0, 4);

    return (
      <section
        className="town-ferry-menu"
        aria-label={`${current?.name ?? "溪谷渡口"}摆渡航线单`}
        data-testid="ferry-route-menu"
      >
        <header>
          <span>
            <Anchor size={14} style={{ display: "inline", verticalAlign: "-2px", marginRight: 6 }} />⛵
            溪谷游船埠 · {current?.name ?? openPierId}
          </span>
          <button
            type="button"
            className="town-ferry-close"
            aria-label="收起渡口菜单"
            onClick={() => onOpenPier(null)}
          >
            <X size={16} />
          </button>
        </header>
        <div className="town-ferry-routes">
          {directTargets.map((target) => {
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
          {secondaryTargets.map(({ target, kind }) => {
            const locked = !isActUnlocked(progression, target.act);
            const isBoat = kind === "relay";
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
                  ) : isBoat ? (
                    <Ship size={13} style={{ display: "inline", verticalAlign: "-2px", marginRight: 5 }} />
                  ) : (
                    <Bell size={13} style={{ display: "inline", verticalAlign: "-2px", marginRight: 5 }} />
                  )}
                  {locked
                    ? `待解锁 · ${target.name}`
                    : isBoat
                      ? `乘船联航 · ${target.name}`
                      : `驿钟快传 · ${target.name}`}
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

  const activeNearPier = nearPierId !== undefined ? nearPierId : (telemetry?.nearPierId ?? null);
  if (!activeNearPier) return null;
  const nearMeta = PIN_BY_ID.get(activeNearPier);
  return (
    <button
      type="button"
      className="town-ferry-prompt"
      data-testid="ferry-proximity-prompt"
      onClick={() => onOpenPier(activeNearPier)}
    >
      <Ship size={15} />
      <span>⛵ 溪谷游船埠 · {nearMeta?.name ?? activeNearPier} · 点击木船或按 E 登船顺流观景</span>
      <kbd>E</kbd>
    </button>
  );
}
