import type {
  ArcadeAction,
  ArcadeEntity,
  ArcadeLevelId,
  ArcadePopup,
  ArcadeState,
} from "../../sim/town/arcade";
import { land, lookout, plotAt } from "../../sim/town/park";
import { lotus, type Point, parkViews, sideSockets, sockets } from "../../sim/town/world";
import type { View } from "./camera";
import { lanes } from "./mechanisms";
import { gauge, instrument, lockClock, mooring, projectAt, towers } from "./probe";

export interface WorldPos3D {
  x: number;
  y: number;
  z: number;
}

export interface ArcadeHotspot {
  key: string;
  kind: "entity" | "slot" | "lever" | "dock" | "beacon" | "valve";
  compact?: boolean;
  label: string;
  sublabel?: string;
  x: number;
  y: number;
  u: number;
  v: number;
  visible: boolean;
  patience?: number;
  urgent: boolean;
  highlighted: boolean;
  refs?: number;
  action: ArcadeAction;
}

export interface ArcadeFloatingText {
  id: number;
  text: string;
  tone: ArcadePopup["tone"];
  x: number;
  y: number;
  u: number;
  v: number;
  progress: number;
}

export interface ArcadeStageFrame {
  hotspots: ArcadeHotspot[];
  popups: ArcadeFloatingText[];
  redAlertAlpha: number;
}

const ferryPlot = plotAt(35)!;

export function arcadeCameraTarget(levelId: ArcadeLevelId): Point {
  switch (levelId) {
    case 1:
      return parkViews[18]!;
    case 2:
      return parkViews[20]!;
    case 3:
      return parkViews[21]!;
    case 4:
      return parkViews[35]!;
    case 5:
      return parkViews[40]!;
  }
}

/**
 * Single source of truth for 3D world coordinates (x, y, z in metres) shared 1:1
 * between WebGL 3D actors (`arcadeActors.ts`) and DOM clickable hotspots (`projectArcadeScene`).
 */
export function arcadeEntityWorldPos(
  levelId: ArcadeLevelId,
  e: ArcadeEntity,
): { pos: WorldPos3D; u: number; v: number } {
  const p = e.progress;
  switch (levelId) {
    case 1: {
      // #17 Lock canals run strictly North (z=-5.55) to South (z=+0.15) at x = lanes[0|1]
      const laneIdx = e.kind === "prefill-raft" ? 1 : 0;
      const x = lanes[laneIdx]!;
      const z = -5.55 + p * 5.7;
      return {
        pos: { x, y: 0.12, z },
        u: laneIdx === 0 ? 0.44 : 0.56,
        v: 0.22 + p * 0.54,
      };
    }
    case 2: {
      // #18 West intake canal flowing East toward waterfall lip (x: -1.45 -> +1.18, z: 1.06 | 2.02)
      const x = -1.45 + p * 2.63;
      const z = e.lane === 0 ? 1.06 : 2.02;
      return {
        pos: { x, y: 0.04, z },
        u: 0.15 + p * 0.2,
        v: e.lane === 0 ? 0.52 : 0.64,
      };
    }
    case 3: {
      // #21 Lotus stream runs North (z=3.4) to South (z=9.9) splitting around lotus (-18.23, 6.99)
      const z = 3.45 + p * 6.45;
      const spread = 0.58 + 0.42 * Math.min(1, Math.abs(p - 0.52) * 2.2);
      const x = lotus.x + (e.lane === 0 ? -1.24 : 1.24) * spread;
      return {
        pos: { x, y: 0.05, z },
        u: e.lane === 0 ? 0.41 : 0.59,
        v: 0.24 + p * 0.52,
      };
    }
    case 4: {
      // #35 Strait crossing from West P-Quay (x - 2.35) to East D1 / D2 Berths (x + 2.45)
      const waitZ = ferryPlot.z + (e.lane === 0 ? -0.48 : 0.52);
      const targetZ = e.assignedDock === 2 ? ferryPlot.z + 1.68 : ferryPlot.z + 0.06;
      const blend = e.assignedDock === 0 ? 0 : Math.min(1, p * 1.35);
      const x = ferryPlot.x - 2.35 + p * 4.8;
      const z = waitZ + (targetZ - waitZ) * blend;
      return {
        pos: { x, y: ferryPlot.y + 0.16, z },
        u: 0.24 + p * 0.5,
        v: 0.44 + e.lane * 0.14,
      };
    }
    case 5: {
      const rank = Math.min(3, Math.max(0, e.lane));
      const [lx, lz, rise] = lookout[rank]!;
      return {
        pos: { x: lx, y: land(lx, lz) + rise + 0.42, z: lz + 0.44 },
        u: 0.24 + rank * 0.17,
        v: 0.42,
      };
    }
  }
}

export function arcadeSlotWorldPos(slotIndex: number): { pos: WorldPos3D; u: number; v: number } {
  if (slotIndex < 16) {
    const s = sockets[slotIndex]!;
    return {
      pos: { x: s.x, y: -0.14, z: s.z },
      u: 0.44 + (slotIndex % 4) * 0.075,
      v: 0.42 + Math.floor(slotIndex / 4) * 0.1,
    };
  }
  const ext = sideSockets[slotIndex - 16]!;
  return {
    pos: { x: ext.x, y: 0.58, z: ext.z },
    u: 0.82,
    v: 0.52 + (slotIndex - 16) * 0.11,
  };
}

function projectScreen(worldPt: Point, fallbackU: number, fallbackV: number, view?: View) {
  if (!view || view.w <= 0 || view.h <= 0) {
    return { x: fallbackU * 960, y: fallbackV * 540, u: fallbackU, v: fallbackV, visible: true };
  }
  const x = Math.round((worldPt.x - view.x) * view.z);
  const y = Math.round((worldPt.y - view.y) * view.z);
  const visible = x >= 24 && x <= view.w - 24 && y >= 52 && y <= view.h - 76;
  return {
    x: visible ? x : Math.round(fallbackU * view.w),
    y: visible ? y : Math.round(fallbackV * view.h),
    u: fallbackU,
    v: fallbackV,
    visible: true,
  };
}

export function projectArcadeScene(state: ArcadeState, view?: View): ArcadeStageFrame {
  const hotspots: ArcadeHotspot[] = [];
  const entityCoords = new Map<number, { x: number; y: number; u: number; v: number }>();
  const slotCoords = new Map<number, { x: number; y: number; u: number; v: number }>();
  const recommendedSlot = state.slots.find((sl) => sl.enabled && sl.occupiedBy === null)?.index ?? -1;

  for (const e of state.entities) {
    if (e.done) continue;
    const { pos: w3, u, v } = arcadeEntityWorldPos(state.levelId, e);
    const labelAnchor =
      state.levelId === 5
        ? towers[Math.min(3, Math.max(0, e.lane))]!
        : projectAt(w3.x, w3.y + (e.kind === "prefill-raft" ? 0.78 : 0.58), w3.z);
    const pos = projectScreen(labelAnchor, u, v, view);
    entityCoords.set(e.id, pos);
    const urgent = e.patience < 0.35 || e.blocked;

    if (state.levelId === 1) {
      const isRaft = e.kind === "prefill-raft";
      hotspots.push({
        key: `ent-${e.id}`,
        kind: "entity",
        compact: !isRaft,
        label: isRaft ? `⚡ ${e.label}` : e.label,
        sublabel: isRaft ? `点击劈切 · 余 ${e.chunksLeft} 节` : e.blocked ? "受阻憋红!" : "护航中",
        ...pos,
        patience: e.patience,
        urgent,
        highlighted: isRaft && e.chunksLeft > 0,
        action: isRaft ? { type: "slice-raft", entityId: e.id } : { type: "set-gate-mode", budgetTier: 1 },
      });
    } else if (state.levelId === 2) {
      hotspots.push({
        key: `ent-${e.id}`,
        kind: "entity",
        label: e.label,
        sublabel: e.chunksLeft > 0 ? `待入池 ${e.chunksLeft} 颗晶格` : "满载起航",
        ...pos,
        patience: e.patience,
        urgent,
        highlighted: e.chunksLeft > 0,
        action: {
          type: "click-slot",
          slotIndex: recommendedSlot >= 0 ? recommendedSlot : 0,
        },
      });
    } else if (state.levelId === 3) {
      hotspots.push({
        key: `ent-${e.id}`,
        kind: "entity",
        label: e.label,
        sublabel: e.stamped ? "✓ 双环共享 ref=2" : "点击盖 +1 对齐印!",
        ...pos,
        patience: e.patience,
        urgent: !e.stamped,
        highlighted: !e.stamped,
        action: { type: "stamp-prefix", entityId: e.id },
      });
    } else if (state.levelId === 4) {
      const targetDock = state.docks[1].open && state.docks[1].busySec <= state.docks[0].busySec ? 2 : 1;
      hotspots.push({
        key: `ent-${e.id}`,
        kind: "entity",
        label: e.label,
        sublabel: e.assignedDock ? `航向 D${e.assignedDock}` : `点此派往 D${targetDock}`,
        ...pos,
        patience: e.patience,
        urgent: e.assignedDock === 0,
        highlighted: e.assignedDock === 0,
        action: { type: "route-dock", dock: targetDock, entityId: e.id },
      });
    } else if (state.levelId === 5) {
      const rank = e.lane as 0 | 1 | 2 | 3;
      hotspots.push({
        key: `beacon-${rank}`,
        kind: "beacon",
        label: `R${rank} 灯塔`,
        sublabel: e.inspected ? `报错 +${e.faultStampMs}ms` : "点击探照巡检",
        ...pos,
        patience: e.patience,
        urgent: e.inspected && e.isFirstFault,
        highlighted: state.lockedRank === rank,
        action: { type: "inspect-beacon", rank },
      });
    }
  }

  if (state.levelId === 1) {
    const leverPos = projectScreen(lockClock, 0.28, 0.46, view);
    const nextTier = state.budgetTier === 1 ? 2 : state.budgetTier === 2 ? 3 : 1;
    hotspots.push({
      key: "lever-budget",
      kind: "lever",
      label: `步预算 · ${state.budgetTier === 1 ? "256t 薄切" : state.budgetTier === 2 ? "512t 均衡" : "1536t 泄洪"}`,
      sublabel: "点此切换闸口",
      ...leverPos,
      urgent: false,
      highlighted: true,
      action: { type: "set-gate-mode", budgetTier: nextTier },
    });
    // Anchor guillotine trigger directly on the East Lock Sluice Beam (-16.22, 1.35, -2.85), clear of lockkeeper
    const sluiceBeamPos = projectScreen(projectAt(-16.22, 1.38, -2.85), 0.63, 0.34, view);
    hotspots.push({
      key: "wheel-chop",
      kind: "lever",
      label: "分块劈筏闸刀",
      sublabel: "Space / 点击劈片",
      ...sluiceBeamPos,
      urgent: state.entities.some((e) => !e.done && e.kind === "prefill-raft"),
      highlighted: true,
      action: { type: "slice-raft" },
    });
  } else if (state.levelId === 2) {
    for (const slot of state.slots) {
      const { pos: s3, u, v } = arcadeSlotWorldPos(slot.index);
      const pos = projectScreen(projectAt(s3.x, s3.y + 0.16, s3.z), u, v, view);
      slotCoords.set(slot.index, pos);
      if (!slot.enabled) continue;
      const free = slot.occupiedBy === null;
      const isRecommended = slot.index === recommendedSlot;
      hotspots.push({
        key: `slot-${slot.index}`,
        kind: "slot",
        compact: true,
        label: `#${slot.index}`,
        ...(isRecommended ? { sublabel: "点此入槽" } : slot.fragment ? { sublabel: "锁" } : {}),
        ...pos,
        urgent: isRecommended,
        highlighted: free,
        refs: slot.refs,
        action: { type: "click-slot", slotIndex: slot.index },
      });
    }
  } else if (state.levelId === 4) {
    const d1Pos = projectScreen(
      projectAt(ferryPlot.x + 2.8, ferryPlot.y + 0.55, ferryPlot.z),
      0.78,
      0.42,
      view,
    );
    const d2Pos = projectScreen(mooring, 0.78, 0.58, view);
    hotspots.push(
      {
        key: "dock-1",
        kind: "dock",
        label: "D1 码头",
        sublabel:
          state.docks[0].busySec > 0.1 ? `解码 ${state.docks[0].busySec.toFixed(1)}s` : "空闲 · 点此派船",
        ...d1Pos,
        urgent: false,
        highlighted: state.docks[0].busySec <= 0.1,
        action: { type: "route-dock", dock: 1 },
      },
      {
        key: "dock-2",
        kind: "dock",
        label: state.docks[1].open ? "D2 码头" : "开启 D2 第二泊位",
        sublabel: !state.docks[1].open
          ? "点击扩容抗背压"
          : state.docks[1].busySec > 0.1
            ? `解码 ${state.docks[1].busySec.toFixed(1)}s`
            : "空闲 · 点此派船",
        ...d2Pos,
        urgent: !state.docks[1].open && state.pHeldBlocks >= 4,
        highlighted: !state.docks[1].open || state.docks[1].busySec <= 0.1,
        action: state.docks[1].open ? { type: "route-dock", dock: 2 } : { type: "open-second-dock" },
      },
    );
  } else if (state.levelId === 5) {
    const valvePos = projectScreen(gauge, 0.74, 0.58, view);
    const restartPos = projectScreen(instrument(38), 0.52, 0.62, view);
    hotspots.push(
      {
        key: "valve-u",
        kind: "valve",
        label: `水闸 u=${(state.utilization / 100).toFixed(2)}`,
        sublabel: `录图余量 ${100 - state.utilization}% · 点此泄压`,
        ...valvePos,
        urgent: state.utilization > 90,
        highlighted: state.utilization > 90,
        action: { type: "vent-headroom", delta: -2 },
      },
      {
        key: "restart-sluice",
        kind: "lever",
        label: "复航总闸",
        sublabel: "锁首错+调好水位后拉闸",
        ...restartPos,
        urgent: false,
        highlighted: state.lockedRank === 3 && state.utilization >= 85 && state.utilization <= 90,
        action: { type: "pull-restart" },
      },
    );
  }

  const popups: ArcadeFloatingText[] = state.popups.map((p) => {
    const anchor = (p.entityId !== undefined ? entityCoords.get(p.entityId) : undefined) ??
      (p.slotIndex !== undefined ? slotCoords.get(p.slotIndex) : undefined) ?? {
        x: (view?.w ?? 960) * 0.5,
        y: (view?.h ?? 540) * 0.34,
        u: 0.5,
        v: 0.34,
      };
    const progress = Math.min(1, p.ageSec / p.ttlSec);
    return {
      id: p.id,
      text: p.text,
      tone: p.tone,
      x: anchor.x,
      y: Math.round(anchor.y - 46 - progress * 38),
      u: anchor.u,
      v: Math.max(0.06, anchor.v - 0.06 - progress * 0.06),
      progress,
    };
  });

  const redAlertAlpha =
    state.phase === "gameover"
      ? 0.42
      : state.overflow > 0.65 || state.hearts === 1
        ? 0.14 + 0.12 * Math.sin(state.elapsedSec * 9)
        : 0;

  return { hotspots, popups, redAlertAlpha };
}

export function hitTestArcadeHotspot(
  hotspots: readonly ArcadeHotspot[],
  px: number,
  py: number,
  radiusPx = 38,
): ArcadeHotspot | null {
  let best: ArcadeHotspot | null = null;
  let bestDist = radiusPx;
  for (const h of hotspots) {
    if (!h.visible) continue;
    const d = Math.hypot(px - h.x, py - h.y);
    if (d <= bestDist) {
      best = h;
      bestDist = d;
    }
  }
  return best;
}
