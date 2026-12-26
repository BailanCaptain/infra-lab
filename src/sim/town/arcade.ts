import type { GameId } from "./replay";

export type ArcadeLevelId = GameId;
export type StarCount = 0 | 1 | 2 | 3;
export type ArcadePhase = "ready" | "running" | "gameover" | "victory";
export type ArcadeSfxKind =
  | "click"
  | "slice"
  | "slot"
  | "stamp"
  | "dispatch"
  | "combo"
  | "warn"
  | "hurt"
  | "gameover"
  | "victory";

export interface ArcadePopup {
  id: number;
  text: string;
  tone: "jade" | "gold" | "plum" | "danger";
  entityId?: number;
  slotIndex?: number;
  ageSec: number;
  ttlSec: number;
}

export interface ArcadeEntity {
  id: number;
  kind: "decode-skiff" | "prefill-raft" | "paged-vessel" | "prefix-boat" | "pd-barge" | "beacon-rank";
  label: string;
  lane: number;
  progress: number;
  patience: number;
  maxPatienceSec: number;
  chunksLeft: number;
  chunksTotal: number;
  stamped: boolean;
  shared: boolean;
  assignedDock: 0 | 1 | 2;
  faultStampMs: number;
  isFirstFault: boolean;
  inspected: boolean;
  blocked: boolean;
  done: boolean;
}

export interface ArcadePoolSlot {
  index: number;
  occupiedBy: number | null;
  fragment: boolean;
  external: boolean;
  enabled: boolean;
  refs: number;
}

export interface ArcadeDockState {
  id: 1 | 2;
  open: boolean;
  busySec: number;
  maxBusySec: number;
  cargoLabel: string | null;
}

export interface ArcadeEvent {
  seq: number;
  sfx: ArcadeSfxKind;
}

export interface WaveSpawn {
  atSec: number;
  wave: 1 | 2 | 3;
  kind: ArcadeEntity["kind"];
  label: string;
  lane: number;
  chunks: number;
  patienceSec: number;
  faultStampMs?: number;
  isFirstFault?: boolean;
}

export interface ArcadeState {
  levelId: ArcadeLevelId;
  phase: ArcadePhase;
  paused: boolean;
  elapsedSec: number;
  durationSec: number;
  wave: 1 | 2 | 3;
  hearts: number;
  maxHearts: number;
  overflow: number;
  score: number;
  combo: number;
  maxCombo: number;
  stars: StarCount;
  failReason: string | null;
  // Level-specific live tactical mechanisms
  budgetTier: 1 | 2 | 3;
  extPoolOpen: boolean;
  extHeat: number;
  defragCooldownSec: number;
  commitHoldActive: boolean;
  warmPrefixReady: boolean;
  savedTokens: number;
  pHeldBlocks: number;
  docks: [ArcadeDockState, ArcadeDockState];
  lockedRank: number;
  utilization: number;
  rebootProgress: number;
  // World entities, slots, popups & audio cues
  spawnCursor: number;
  nextEntityId: number;
  nextPopupId: number;
  eventSeq: number;
  entities: ArcadeEntity[];
  slots: ArcadePoolSlot[];
  popups: ArcadePopup[];
  events: ArcadeEvent[];
  servedCount: number;
  perfectCount: number;
}

export type ArcadeAction =
  | { type: "start" }
  | { type: "restart" }
  | { type: "toggle-pause" }
  | { type: "slice-raft"; entityId?: number }
  | { type: "set-gate-mode"; budgetTier: 1 | 2 | 3 }
  | { type: "click-slot"; slotIndex: number }
  | { type: "toggle-ext-pool" }
  | { type: "defrag-pulse" }
  | { type: "stamp-prefix"; entityId?: number }
  | { type: "toggle-commit-gate" }
  | { type: "route-dock"; dock: 1 | 2; entityId?: number }
  | { type: "open-second-dock" }
  | { type: "inspect-beacon"; rank: 0 | 1 | 2 | 3 }
  | { type: "vent-headroom"; delta: number }
  | { type: "pull-restart" };

export const LEVEL_DURATIONS: Record<ArcadeLevelId, number> = {
  1: 42,
  2: 44,
  3: 40,
  4: 44,
  5: 32,
};

export const LEVEL_WAVES: Record<ArcadeLevelId, readonly WaveSpawn[]> = {
  1: [
    { atSec: 0.4, wave: 1, kind: "decode-skiff", label: "短快舟 A1", lane: 0, chunks: 1, patienceSec: 7.5 },
    { atSec: 2.8, wave: 1, kind: "decode-skiff", label: "短快舟 A2", lane: 0, chunks: 1, patienceSec: 7.5 },
    { atSec: 5.5, wave: 1, kind: "prefill-raft", label: "4K 长木筏 B1", lane: 1, chunks: 3, patienceSec: 11 },
    { atSec: 7.2, wave: 1, kind: "decode-skiff", label: "短快舟 A3", lane: 0, chunks: 1, patienceSec: 7.0 },
    { atSec: 13.0, wave: 2, kind: "prefill-raft", label: "6K 巨筏 B2", lane: 1, chunks: 4, patienceSec: 12 },
    { atSec: 14.2, wave: 2, kind: "decode-skiff", label: "短快舟 A4", lane: 0, chunks: 1, patienceSec: 6.8 },
    { atSec: 17.5, wave: 2, kind: "decode-skiff", label: "短快舟 A5", lane: 0, chunks: 1, patienceSec: 6.8 },
    {
      atSec: 21.0,
      wave: 2,
      kind: "prefill-raft",
      label: "4K 长木筏 B3",
      lane: 1,
      chunks: 3,
      patienceSec: 10.5,
    },
    {
      atSec: 26.5,
      wave: 3,
      kind: "prefill-raft",
      label: "8K 洪峰巨筏 B4",
      lane: 1,
      chunks: 5,
      patienceSec: 13,
    },
    {
      atSec: 27.6,
      wave: 3,
      kind: "decode-skiff",
      label: "急件快舟 A6",
      lane: 0,
      chunks: 1,
      patienceSec: 6.2,
    },
    {
      atSec: 30.8,
      wave: 3,
      kind: "decode-skiff",
      label: "急件快舟 A7",
      lane: 0,
      chunks: 1,
      patienceSec: 6.2,
    },
    {
      atSec: 33.5,
      wave: 3,
      kind: "prefill-raft",
      label: "6K 巨筏 B5",
      lane: 1,
      chunks: 4,
      patienceSec: 11.5,
    },
    {
      atSec: 35.2,
      wave: 3,
      kind: "decode-skiff",
      label: "终班快舟 A8",
      lane: 0,
      chunks: 1,
      patienceSec: 6.5,
    },
  ],
  2: [
    {
      atSec: 0.5,
      wave: 1,
      kind: "paged-vessel",
      label: "请求 A · 2页",
      lane: 0,
      chunks: 2,
      patienceSec: 9.5,
    },
    { atSec: 4.5, wave: 1, kind: "paged-vessel", label: "请求 B · 3页", lane: 1, chunks: 3, patienceSec: 10 },
    {
      atSec: 10.0,
      wave: 1,
      kind: "paged-vessel",
      label: "请求 C · 2页",
      lane: 0,
      chunks: 2,
      patienceSec: 9.5,
    },
    {
      atSec: 15.0,
      wave: 2,
      kind: "paged-vessel",
      label: "长对话 D · 4页",
      lane: 1,
      chunks: 4,
      patienceSec: 11,
    },
    {
      atSec: 19.5,
      wave: 2,
      kind: "paged-vessel",
      label: "双子扩容 E · 3页",
      lane: 0,
      chunks: 3,
      patienceSec: 10,
    },
    {
      atSec: 24.0,
      wave: 2,
      kind: "paged-vessel",
      label: "双子扩容 F · 3页",
      lane: 1,
      chunks: 3,
      patienceSec: 10,
    },
    {
      atSec: 29.0,
      wave: 3,
      kind: "paged-vessel",
      label: "晚高峰 G · 4页",
      lane: 0,
      chunks: 4,
      patienceSec: 10.5,
    },
    {
      atSec: 33.5,
      wave: 3,
      kind: "paged-vessel",
      label: "晚高峰 H · 4页",
      lane: 1,
      chunks: 4,
      patienceSec: 10.5,
    },
  ],
  3: [
    {
      atSec: 0.5,
      wave: 1,
      kind: "prefix-boat",
      label: "系统提示 #1 (256词)",
      lane: 0,
      chunks: 2,
      patienceSec: 8.5,
    },
    {
      atSec: 5.0,
      wave: 1,
      kind: "prefix-boat",
      label: "同前缀 #2 (256词)",
      lane: 1,
      chunks: 2,
      patienceSec: 8.5,
    },
    {
      atSec: 11.0,
      wave: 2,
      kind: "prefix-boat",
      label: "多轮客服 #3 (256词)",
      lane: 0,
      chunks: 2,
      patienceSec: 8.0,
    },
    {
      atSec: 14.2,
      wave: 2,
      kind: "prefix-boat",
      label: "并发追随 #4 (256词)",
      lane: 1,
      chunks: 2,
      patienceSec: 8.0,
    },
    {
      atSec: 20.0,
      wave: 2,
      kind: "prefix-boat",
      label: "Agent 模板 #5 (256词)",
      lane: 0,
      chunks: 2,
      patienceSec: 7.8,
    },
    {
      atSec: 25.5,
      wave: 3,
      kind: "prefix-boat",
      label: "洪峰同源 #6 (256词)",
      lane: 1,
      chunks: 2,
      patienceSec: 7.2,
    },
    {
      atSec: 29.0,
      wave: 3,
      kind: "prefix-boat",
      label: "洪峰同源 #7 (256词)",
      lane: 0,
      chunks: 2,
      patienceSec: 7.2,
    },
    {
      atSec: 32.5,
      wave: 3,
      kind: "prefix-boat",
      label: "终班同源 #8 (256词)",
      lane: 1,
      chunks: 2,
      patienceSec: 7.2,
    },
  ],
  4: [
    { atSec: 0.5, wave: 1, kind: "pd-barge", label: "KV 渡船 #1", lane: 0, chunks: 2, patienceSec: 8.5 },
    { atSec: 4.0, wave: 1, kind: "pd-barge", label: "KV 渡船 #2", lane: 1, chunks: 2, patienceSec: 8.5 },
    { atSec: 9.0, wave: 1, kind: "pd-barge", label: "KV 渡船 #3", lane: 0, chunks: 2, patienceSec: 8.5 },
    { atSec: 14.0, wave: 2, kind: "pd-barge", label: "长解码艇 #4", lane: 1, chunks: 3, patienceSec: 9.0 },
    { atSec: 17.5, wave: 2, kind: "pd-barge", label: "短快闪艇 #5", lane: 0, chunks: 1, patienceSec: 7.5 },
    { atSec: 22.0, wave: 2, kind: "pd-barge", label: "KV 渡船 #6", lane: 1, chunks: 2, patienceSec: 8.0 },
    { atSec: 27.5, wave: 3, kind: "pd-barge", label: "洪峰重载 #7", lane: 0, chunks: 3, patienceSec: 8.5 },
    { atSec: 30.5, wave: 3, kind: "pd-barge", label: "洪峰快艇 #8", lane: 1, chunks: 1, patienceSec: 7.2 },
    { atSec: 34.0, wave: 3, kind: "pd-barge", label: "终班渡船 #9", lane: 0, chunks: 2, patienceSec: 7.8 },
  ],
  5: [
    {
      atSec: 0,
      wave: 1,
      kind: "beacon-rank",
      label: "Rank 0 · EI0006 建链超时",
      lane: 0,
      chunks: 1,
      patienceSec: 30,
      faultStampMs: 512,
      isFirstFault: false,
    },
    {
      atSec: 0,
      wave: 1,
      kind: "beacon-rank",
      label: "Rank 1 · EI0006 建链超时",
      lane: 1,
      chunks: 1,
      patienceSec: 30,
      faultStampMs: 519,
      isFirstFault: false,
    },
    {
      atSec: 0,
      wave: 1,
      kind: "beacon-rank",
      label: "Rank 2 · EI0006 建链超时",
      lane: 2,
      chunks: 1,
      patienceSec: 30,
      faultStampMs: 524,
      isFirstFault: false,
    },
    {
      atSec: 0,
      wave: 1,
      kind: "beacon-rank",
      label: "Rank 3 · 录图 NPU OOM",
      lane: 3,
      chunks: 1,
      patienceSec: 30,
      faultStampMs: 384,
      isFirstFault: true,
    },
  ],
};

function buildInitialSlots(levelId: ArcadeLevelId): ArcadePoolSlot[] {
  const fragmentIds = new Set(levelId === 2 ? [1, 4, 6, 9, 12, 14] : [0, 1]);
  return Array.from({ length: 18 }, (_, index) => {
    const external = index >= 16;
    const fragment = !external && fragmentIds.has(index);
    return {
      index,
      occupiedBy: fragment ? -1 : null,
      fragment,
      external,
      enabled: !external,
      refs: levelId === 3 && index < 2 ? 1 : fragment ? 1 : 0,
    };
  });
}

export function createArcadeState(levelId: ArcadeLevelId, autoStart = false): ArcadeState {
  const base: ArcadeState = {
    levelId,
    phase: autoStart ? "running" : "ready",
    paused: false,
    elapsedSec: 0,
    durationSec: LEVEL_DURATIONS[levelId],
    wave: 1,
    hearts: 3,
    maxHearts: 3,
    overflow: 0,
    score: 0,
    combo: 0,
    maxCombo: 0,
    stars: 0,
    failReason: null,
    budgetTier: 2,
    extPoolOpen: false,
    extHeat: 0,
    defragCooldownSec: 0,
    commitHoldActive: false,
    warmPrefixReady: true,
    savedTokens: 0,
    pHeldBlocks: 0,
    docks: [
      { id: 1, open: true, busySec: 0, maxBusySec: 1, cargoLabel: null },
      { id: 2, open: false, busySec: 0, maxBusySec: 1, cargoLabel: null },
    ],
    lockedRank: -1,
    utilization: 96,
    rebootProgress: 0,
    spawnCursor: 0,
    nextEntityId: 1,
    nextPopupId: 1,
    eventSeq: 0,
    entities: [],
    slots: buildInitialSlots(levelId),
    popups: [],
    events: [],
    servedCount: 0,
    perfectCount: 0,
  };
  return autoStart ? spawnDueEntities(base) : base;
}

function emitSfx(s: ArcadeState, sfx: ArcadeSfxKind) {
  s.eventSeq += 1;
  s.events = [...s.events.slice(-7), { seq: s.eventSeq, sfx }];
}

function addPopup(
  s: ArcadeState,
  text: string,
  tone: ArcadePopup["tone"],
  opts?: { entityId?: number | undefined; slotIndex?: number | undefined },
) {
  s.popups = [
    ...s.popups.slice(-9),
    {
      id: s.nextPopupId++,
      text,
      tone,
      ...(opts?.entityId !== undefined ? { entityId: opts.entityId } : {}),
      ...(opts?.slotIndex !== undefined ? { slotIndex: opts.slotIndex } : {}),
      ageSec: 0,
      ttlSec: 1.25,
    },
  ];
}

function awardComboScore(
  s: ArcadeState,
  basePoints: number,
  label: string,
  entityId?: number,
  slotIndex?: number,
) {
  s.combo += 1;
  if (s.combo > s.maxCombo) s.maxCombo = s.combo;
  const mult = Math.min(4, 1 + Math.floor(s.combo / 3));
  const gained = basePoints * mult;
  s.score += gained;
  const tag = mult > 1 ? `${label} +${gained} ×${mult}!` : `${label} +${gained}`;
  addPopup(s, tag, mult >= 3 ? "gold" : "jade", { entityId, slotIndex });
  if (s.combo > 0 && s.combo % 3 === 0) emitSfx(s, "combo");
}

export function evaluateArcadeStars(s: ArcadeState): StarCount {
  if (s.phase !== "victory") return 0;
  if (s.levelId === 5) {
    if (s.hearts === 3 && s.utilization >= 88 && s.utilization <= 90 && s.elapsedSec <= 22) return 3;
    if (s.hearts >= 2 && s.utilization >= 85 && s.utilization <= 90) return 2;
    return 1;
  }
  const totalWaves = LEVEL_WAVES[s.levelId].length;
  const ratio = totalWaves > 0 ? s.perfectCount / totalWaves : 1;
  if (s.hearts === 3 && ratio >= 0.72 && s.extHeat < 0.75) return 3;
  if (s.hearts >= 2 && ratio >= 0.45) return 2;
  return 1;
}

function cloneState(state: ArcadeState): ArcadeState {
  return {
    ...state,
    docks: [{ ...state.docks[0] }, { ...state.docks[1] }],
    entities: state.entities.map((e) => ({ ...e })),
    slots: state.slots.map((sl) => ({ ...sl })),
    popups: state.popups.map((p) => ({ ...p })),
    events: state.events.slice(),
  };
}

function spawnDueEntities(s: ArcadeState): ArcadeState {
  const schedule = LEVEL_WAVES[s.levelId];
  while (s.spawnCursor < schedule.length && schedule[s.spawnCursor]!.atSec <= s.elapsedSec + 1e-6) {
    const spec = schedule[s.spawnCursor++]!;
    if (spec.wave > s.wave) s.wave = spec.wave;
    s.entities.push({
      id: s.nextEntityId++,
      kind: spec.kind,
      label: spec.label,
      lane: spec.lane,
      progress: spec.kind === "beacon-rank" ? 0.5 : 0.04,
      patience: 1,
      maxPatienceSec: spec.patienceSec,
      chunksLeft: spec.chunks,
      chunksTotal: spec.chunks,
      stamped: false,
      shared: false,
      assignedDock: 0,
      faultStampMs: spec.faultStampMs ?? 0,
      isFirstFault: spec.isFirstFault ?? false,
      inspected: false,
      blocked: spec.kind === "paged-vessel" || spec.kind === "pd-barge",
      done: false,
    });
    if (s.levelId === 4 && spec.kind === "pd-barge") {
      s.pHeldBlocks = Math.min(8, s.pHeldBlocks + 2);
    }
  }
  return s;
}

function releaseEntitySlots(s: ArcadeState, entityId: number) {
  for (const slot of s.slots) {
    if (slot.occupiedBy === entityId) {
      slot.occupiedBy = null;
      slot.refs = 0;
    }
  }
}

export function applyArcadeAction(prev: ArcadeState, action: ArcadeAction): ArcadeState {
  if (action.type === "restart") {
    const fresh = createArcadeState(prev.levelId, true);
    emitSfx(fresh, "click");
    return fresh;
  }
  const s = cloneState(prev);
  if (action.type === "start") {
    if (s.phase === "ready") {
      s.phase = "running";
      s.paused = false;
      spawnDueEntities(s);
      emitSfx(s, "click");
    }
    return s;
  }
  if (action.type === "toggle-pause") {
    if (s.phase === "running") {
      s.paused = !s.paused;
      emitSfx(s, "click");
    }
    return s;
  }
  if (s.phase !== "running" || s.paused) return s;

  switch (action.type) {
    case "set-gate-mode": {
      s.budgetTier = action.budgetTier;
      emitSfx(s, "click");
      const names = { 1: "256t 护航薄切", 2: "512t 均衡水闸", 3: "1536t 全开泄洪" } as const;
      addPopup(s, names[action.budgetTier], action.budgetTier === 1 ? "jade" : "gold");
      return s;
    }
    case "slice-raft": {
      const raft = s.entities.find(
        (e) =>
          !e.done &&
          e.kind === "prefill-raft" &&
          e.chunksLeft > 0 &&
          (action.entityId === undefined || e.id === action.entityId),
      );
      if (!raft) return s;
      raft.chunksLeft -= 1;
      raft.progress = Math.min(0.92, raft.progress + 0.2);
      raft.patience = Math.min(1, raft.patience + 0.16);
      emitSfx(s, "slice");
      for (const skiff of s.entities) {
        if (!skiff.done && skiff.kind === "decode-skiff") {
          skiff.blocked = false;
          skiff.progress = Math.min(0.98, skiff.progress + 0.26);
          skiff.patience = Math.min(1, skiff.patience + 0.24);
        }
      }
      if (raft.chunksLeft <= 0) {
        raft.done = true;
        raft.progress = 1;
        s.servedCount += 1;
        if (raft.patience >= 0.4) s.perfectCount += 1;
        awardComboScore(s, 150, "巨筏切完", raft.id);
      } else {
        awardComboScore(s, 80, `薄切余${raft.chunksLeft}片`, raft.id);
      }
      s.overflow = Math.max(0, s.overflow - 0.14);
      return s;
    }
    case "click-slot": {
      const slot = s.slots[action.slotIndex];
      const vessel = s.entities.find((e) => !e.done && e.kind === "paged-vessel" && e.chunksLeft > 0);
      if (!slot || !slot.enabled || slot.occupiedBy !== null || !vessel) return s;
      slot.occupiedBy = vessel.id;
      slot.refs = 1;
      vessel.chunksLeft -= 1;
      vessel.patience = Math.min(1, vessel.patience + 0.18);
      vessel.progress = Math.min(0.94, vessel.progress + 0.22);
      emitSfx(s, "slot");
      if (vessel.chunksLeft <= 0) {
        vessel.blocked = false;
        awardComboScore(s, 130, "散装满页发车", vessel.id, slot.index);
      } else {
        addPopup(s, `P#${slot.index} 入槽`, slot.external ? "gold" : "jade", { slotIndex: slot.index });
      }
      s.overflow = Math.max(0, s.overflow - 0.1);
      return s;
    }
    case "toggle-ext-pool": {
      s.extPoolOpen = !s.extPoolOpen;
      for (const idx of [16, 17]) {
        const sl = s.slots[idx]!;
        sl.enabled = s.extPoolOpen;
        if (!s.extPoolOpen && sl.occupiedBy === null) sl.refs = 0;
      }
      emitSfx(s, "click");
      addPopup(s, s.extPoolOpen ? "+2 外接池接通" : "外接池断开散热", s.extPoolOpen ? "gold" : "jade");
      return s;
    }
    case "defrag-pulse": {
      if (s.defragCooldownSec > 0) return s;
      let cleared = 0;
      for (const sl of s.slots) {
        if (sl.fragment && cleared < 2) {
          sl.fragment = false;
          sl.occupiedBy = null;
          sl.refs = 0;
          cleared += 1;
        }
      }
      s.defragCooldownSec = 6;
      emitSfx(s, "slot");
      addPopup(s, cleared ? `回收 ${cleared} 块闲置页` : "当前无冷碎片", "jade");
      return s;
    }
    case "stamp-prefix": {
      const boat = s.entities.find(
        (e) =>
          !e.done &&
          e.kind === "prefix-boat" &&
          !e.stamped &&
          (action.entityId === undefined || e.id === action.entityId),
      );
      if (!boat) return s;
      boat.stamped = true;
      boat.shared = s.warmPrefixReady;
      boat.patience = Math.min(1, boat.patience + 0.25);
      emitSfx(s, "stamp");
      if (boat.shared) {
        s.savedTokens += 127;
        s.slots[0]!.refs = 2;
        s.slots[1]!.refs = 2;
        awardComboScore(s, 140, "+1词省127词", boat.id);
      } else {
        awardComboScore(s, 70, "刻章预热首块", boat.id);
      }
      s.overflow = Math.max(0, s.overflow - 0.12);
      return s;
    }
    case "toggle-commit-gate": {
      s.commitHoldActive = !s.commitHoldActive;
      emitSfx(s, "click");
      addPopup(s, s.commitHoldActive ? "同步阀：等首船落章" : "同步阀：自由放行", "plum");
      return s;
    }
    case "open-second-dock": {
      s.docks[1].open = !s.docks[1].open;
      emitSfx(s, "click");
      addPopup(s, s.docks[1].open ? "D2 泊位开启" : "D2 泊位休眠", s.docks[1].open ? "jade" : "gold");
      return s;
    }
    case "route-dock": {
      const dock = s.docks[action.dock - 1]!;
      if (!dock.open || dock.busySec > 0.25) {
        emitSfx(s, "warn");
        addPopup(s, `D${action.dock} 泊位忙碌!`, "danger");
        return s;
      }
      const barge = s.entities.find(
        (e) =>
          !e.done &&
          e.kind === "pd-barge" &&
          e.assignedDock === 0 &&
          (action.entityId === undefined || e.id === action.entityId),
      );
      if (!barge) return s;
      barge.assignedDock = action.dock;
      barge.blocked = false;
      const hold = 1.4 + barge.chunksTotal * 0.75;
      dock.busySec = hold;
      dock.maxBusySec = hold;
      dock.cargoLabel = barge.label;
      s.pHeldBlocks = Math.max(0, s.pHeldBlocks - 2);
      s.overflow = Math.max(0, s.overflow - 0.16);
      emitSfx(s, "dispatch");
      awardComboScore(s, 120, `摆渡→D${action.dock} 释池`, barge.id);
      return s;
    }
    case "inspect-beacon": {
      const tower = s.entities.find((e) => e.kind === "beacon-rank" && e.lane === action.rank);
      if (!tower) return s;
      tower.inspected = true;
      s.lockedRank = action.rank;
      if (tower.isFirstFault) {
        emitSfx(s, "stamp");
        awardComboScore(s, 200, `揪出首错 R${action.rank} (384ms)!`, tower.id);
      } else {
        s.combo = 0;
        emitSfx(s, "warn");
        addPopup(s, `R${action.rank} 仅是连带超时 (${tower.faultStampMs}ms)`, "plum", { entityId: tower.id });
      }
      return s;
    }
    case "vent-headroom": {
      s.utilization = Math.max(80, Math.min(98, s.utilization + action.delta));
      emitSfx(s, "click");
      const ok = s.utilization >= 85 && s.utilization <= 90;
      addPopup(
        s,
        `水闸 u=${(s.utilization / 100).toFixed(2)} (预留${100 - s.utilization}%)`,
        ok ? "jade" : "gold",
      );
      return s;
    }
    case "pull-restart": {
      if (s.levelId !== 5) return s;
      const firstTower = s.entities.find((e) => e.isFirstFault);
      const rankOk = firstTower ? s.lockedRank === firstTower.lane : false;
      const memOk = s.utilization >= 85 && s.utilization <= 90;
      if (rankOk && memOk) {
        s.rebootProgress = 1;
        s.phase = "victory";
        s.servedCount = 4;
        s.perfectCount = s.hearts === 3 ? 4 : 2;
        s.score += s.hearts * 250 + Math.round((s.durationSec - s.elapsedSec) * 20);
        s.stars = evaluateArcadeStars(s);
        emitSfx(s, "victory");
        addPopup(s, "四塔复明 · 录图通过!", "gold");
      } else {
        s.hearts = Math.max(0, s.hearts - 1);
        s.combo = 0;
        emitSfx(s, "hurt");
        const why = !rankOk
          ? "未锁定真正首错灯塔!"
          : s.utilization > 90
            ? "预留不足，录图再次 OOM!"
            : "水位过低，KV 并发容量不足!";
        addPopup(s, why, "danger");
        if (s.hearts <= 0) {
          s.phase = "gameover";
          s.failReason = "盲目重启耗尽集群容错配额，四塔彻底熄灭";
          emitSfx(s, "gameover");
        }
      }
      return s;
    }
  }
}

export function stepArcade(prev: ArcadeState, rawDtSec: number): ArcadeState {
  if (prev.phase !== "running" || prev.paused || rawDtSec <= 0) return prev;
  const dt = Math.min(0.1, rawDtSec);
  const s = cloneState(prev);
  s.elapsedSec += dt;
  spawnDueEntities(s);

  // Update popups & cooldowns
  s.popups = s.popups.map((p) => ({ ...p, ageSec: p.ageSec + dt })).filter((p) => p.ageSec < p.ttlSec);
  if (s.defragCooldownSec > 0) s.defragCooldownSec = Math.max(0, s.defragCooldownSec - dt);
  if (s.extPoolOpen) s.extHeat = Math.min(1, s.extHeat + dt * 0.032);
  else s.extHeat = Math.max(0, s.extHeat - dt * 0.02);

  for (const dock of s.docks) {
    if (dock.busySec > 0) {
      dock.busySec = Math.max(0, dock.busySec - dt);
      if (dock.busySec === 0) dock.cargoLabel = null;
    }
  }

  if (s.levelId === 5) {
    const remainRatio = Math.max(0, 1 - s.elapsedSec / s.durationSec);
    s.overflow = 1 - remainRatio;
    for (const tower of s.entities) tower.patience = remainRatio;
    if (s.elapsedSec >= s.durationSec) {
      s.phase = "gameover";
      s.hearts = 0;
      s.failReason = "暴风雨夜 HCCL 30秒看门狗超时，集群连接全部熔断";
      emitSfx(s, "gameover");
    }
    return s;
  }

  const activeRaft =
    s.levelId === 1 && s.entities.some((e) => !e.done && e.kind === "prefill-raft" && e.chunksLeft > 0);
  let waitingPressure = 0;

  for (const e of s.entities) {
    if (e.done) continue;
    let speed = 0.16;
    let patienceDrain = 1 / e.maxPatienceSec;

    if (s.levelId === 1) {
      if (e.kind === "prefill-raft") {
        // Tier 3 drains giant rafts fast automatically; Tier 1 requires player chops or creeps slowly
        const autoChopRate = s.budgetTier === 3 ? 0.55 : s.budgetTier === 2 ? 0.24 : 0.1;
        speed = 0.04 + autoChopRate * 0.14;
        e.blocked = s.budgetTier === 1 && e.chunksLeft > 1;
        if (
          s.budgetTier === 3 &&
          e.progress > 0.35 + (e.chunksTotal - e.chunksLeft) * 0.14 &&
          e.chunksLeft > 1
        ) {
          e.chunksLeft -= 1;
        }
      } else {
        // Decode skiffs stall severely if a giant raft hogs the wheel in Tier 3 (1536t unchunked!)
        const hogged = activeRaft && s.budgetTier === 3;
        const slowed = activeRaft && s.budgetTier === 2;
        e.blocked = hogged;
        speed = hogged ? 0.015 : slowed ? 0.11 : 0.23;
        patienceDrain = (hogged ? 2.1 : slowed ? 1.15 : 0.55) / e.maxPatienceSec;
      }
    } else if (s.levelId === 2) {
      e.blocked = e.chunksLeft > 0;
      speed = e.blocked ? 0.025 : 0.34;
      patienceDrain = (e.blocked ? 1.25 : 0.35) / e.maxPatienceSec;
    } else if (s.levelId === 3) {
      const held = s.commitHoldActive && !e.stamped && e.progress > 0.32;
      e.blocked = !e.stamped;
      speed = held ? 0.01 : e.stamped ? 0.32 : 0.11;
      patienceDrain = (e.stamped ? 0.35 : 1.35) / e.maxPatienceSec;
    } else if (s.levelId === 4) {
      e.blocked = e.assignedDock === 0;
      speed = e.blocked ? 0.02 : 0.36;
      patienceDrain = (e.blocked ? 1.3 : 0.3) / e.maxPatienceSec;
    }

    e.progress = Math.min(1, e.progress + speed * dt);
    e.patience = Math.max(0, e.patience - patienceDrain * dt);
    if (e.blocked) waitingPressure += 1;

    // Completion at downstream exit
    if (e.progress >= 1) {
      if (s.levelId === 1 && e.kind === "prefill-raft" && e.chunksLeft > 1) {
        e.progress = 0.94;
        e.blocked = true;
      } else if ((s.levelId === 2 && e.chunksLeft > 0) || (s.levelId === 4 && e.assignedDock === 0)) {
        e.progress = 0.9;
      } else if (s.levelId === 3 && !e.stamped) {
        // Unstamped 256t boat hits exit by brute recomputation: heats overflow & breaks combo!
        e.done = true;
        s.combo = 0;
        s.servedCount += 1;
        s.overflow = Math.min(1, s.overflow + 0.24);
        emitSfx(s, "warn");
        addPopup(s, "未盖章重算 128词! 过热!", "danger", { entityId: e.id });
      } else {
        e.done = true;
        releaseEntitySlots(s, e.id);
        s.servedCount += 1;
        if (e.patience >= 0.35) s.perfectCount += 1;
        awardComboScore(s, 100, `${e.label} 通行`, e.id);
      }
      continue;
    }

    // Patience timeout -> hurt heart!
    if (e.patience <= 0) {
      e.done = true;
      releaseEntitySlots(s, e.id);
      if (s.levelId === 4 && e.assignedDock === 0) s.pHeldBlocks = Math.max(0, s.pHeldBlocks - 2);
      s.hearts = Math.max(0, s.hearts - 1);
      s.combo = 0;
      s.overflow = Math.min(1, s.overflow + 0.28);
      emitSfx(s, "hurt");
      addPopup(s, `${e.label} 超时断流! −1♥`, "danger", { entityId: e.id });
    }
  }

  // Canal overflow pressure dynamics
  const extraHold = s.levelId === 4 ? Math.max(0, s.pHeldBlocks - 2) * 0.035 : 0;
  const deltaOverflow = waitingPressure >= 2 ? (waitingPressure - 1) * 0.055 + extraHold : -0.06 + extraHold;
  s.overflow = Math.max(0, Math.min(1, s.overflow + deltaOverflow * dt));

  if (s.hearts <= 0 || s.overflow >= 1) {
    s.phase = "gameover";
    s.failReason =
      s.overflow >= 1
        ? "GAME OVER · 河道队列溢流熔断（阻塞船只过多触发背压死锁）"
        : "GAME OVER · 关键请求超时断流（TPOT / TTFT 违约耗尽护航生命）";
    emitSfx(s, "gameover");
    return s;
  }

  const allSpawned = s.spawnCursor >= LEVEL_WAVES[s.levelId].length;
  const allDone = allSpawned && s.entities.every((e) => e.done);
  if (allDone || s.elapsedSec >= s.durationSec + 8) {
    s.phase = "victory";
    s.score += s.hearts * 200;
    s.stars = evaluateArcadeStars(s);
    emitSfx(s, "victory");
  }
  return s;
}

// ============================================================================

// ============================================================================
// Stage D v2: Inference-Architect Tactical Arcade Engine (640x420 logical)
// Pure deterministic 60Hz state machine for all 5 strategic vLLM/Ascend games.
// ============================================================================

export const WB_W = 640;
export const WB_H = 420;

export type WorkbenchSfxKind = ArcadeSfxKind | "perfect" | "jam" | "switch";

export interface WbParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  ttl: number;
  size: number;
  color: string;
}

export interface WbPopup {
  id: number;
  x: number;
  y: number;
  text: string;
  tone: "jade" | "gold" | "plum" | "danger";
  age: number;
  ttl: number;
}

// ---------- G1: #18 PagedAttention Dynamic KV Pool + CPU Swap + Preemption ----------

export interface G1Cell {
  row: number;
  col: number;
  seqId: number | null;
  color: string;
  label: string;
  flash: number;
}

export interface G1ActiveSeq {
  id: number;
  label: string;
  color: string;
  pages: number;
  targetPages: number;
  growTimer: number;
  growInterval: number;
  starved: boolean;
}

export interface G1QueuedReq {
  id: number;
  label: string;
  color: string;
  prefillPages: number;
  targetPages: number;
  patience: number;
  maxPatience: number;
}

export interface G1SwappedSeq {
  id: number;
  label: string;
  color: string;
  pages: number;
  targetPages: number;
  growInterval: number;
  swapCooldown: number;
}

export interface G1State {
  cols: 6;
  rows: 4;
  cells: G1Cell[];
  active: G1ActiveSeq[];
  queue: G1QueuedReq[];
  swapSlots: G1SwappedSeq[];
  swapCapacity: 4;
  selectedSeqId: number | null;
  deadlockSec: number;
  deadlockLimit: number;
  spawnTimer: number;
  nextSeqId: number;
  preemptCount: number;
  swapInCount: number;
  recomputeCount: number;
  /** Shadow contiguous baseline tracker to visualize fragmentation OOM */
  baselineBlocks: (number | null)[];
  baselineOomCount: number;
  baselineUtilPct: number;
  lastTip: string;
}

// ---------- G2: #20 Chunked Prefill Budget Throttle (TTFT vs TPOT) ----------

export type G2BudgetGear = 256 | 512 | 1024 | 2048;

export interface G2PrefillRaft {
  id: number;
  label: string;
  tokensTotal: number;
  tokensDone: number;
  ttftElapsed: number;
  ttftLimit: number;
  x: number;
  done: boolean;
}

export interface G2DecodeBoat {
  id: number;
  x: number;
  y: number;
  speed: number;
  jitter: number;
}

export interface G2State {
  budget: G2BudgetGear;
  stepTimer: number;
  stepInterval: number;
  stepLatencyMs: number;
  displayLatencyMs: number;
  tpotRedlineMs: 50;
  mfuPct: number;
  tpotStress: number;
  activeDecodes: number;
  targetDecodes: number;
  gateRemaining: number;
  gateCooldown: number;
  priorityRaftId: number | null;
  rafts: G2PrefillRaft[];
  boats: G2DecodeBoat[];
  spawnTimer: number;
  waveIndex: 1 | 2 | 3;
  waveTitle: string;
  raftsSpawned: number;
  nextId: number;
  highMfuSteps: number;
  lastTip: string;
}

// ---------- G3: #21 RadixAttention 4-Slot Pin & Hot/Cold Eviction ----------

export type PrefixIcon = "cust" | "fin" | "sql" | "agent" | "noise";

export interface G3CacheSlot {
  slotIndex: 0 | 1 | 2 | 3;
  prefix: Exclude<PrefixIcon, "noise"> | null;
  pinned: boolean;
  lastUsedStep: number;
  hitCount: number;
  flash: number;
}

export interface G3IncomingReq {
  id: number;
  prefix: PrefixIcon;
  label: string;
  promptK: number;
  timer: number;
  maxTimer: number;
}

export interface G3State {
  slots: [G3CacheSlot, G3CacheSlot, G3CacheSlot, G3CacheSlot];
  maxPins: 2;
  current: G3IncomingReq | null;
  forecast: G3IncomingReq[];
  furnaceHeat: number;
  stepCounter: number;
  hits: number;
  misses: number;
  noiseBypassed: number;
  noisePolluted: number;
  tokensSavedK: number;
  processed: number;
  nextId: number;
  lastTip: string;
}

// ---------- G4: #35 P/D Disaggregation xPyD Ratio & RDMA Backpressure ----------

export type G4NodeRole = "P" | "D";

export interface G4Node {
  id: 0 | 1 | 2 | 3;
  role: G4NodeRole;
  drainingSec: number;
  pendingRole: G4NodeRole | null;
  busyJobId: number | null;
  busyLabel: string;
  jobElapsed: number;
  jobDuration: number;
  stalled: boolean;
}

export interface G4QueuedReq {
  id: number;
  label: string;
  regime: "rag" | "cot" | "mix";
  prefillSec: number;
  decodeSec: number;
  patience: number;
  maxPatience: number;
}

export interface G4RdmaPacket {
  id: number;
  label: string;
  decodeSec: number;
  transit: number;
  ready: boolean;
}

export interface G4State {
  nodes: [G4Node, G4Node, G4Node, G4Node];
  queue: G4QueuedReq[];
  rdmaBus: G4RdmaPacket[];
  rdmaCapacity: 4;
  backpressureActive: boolean;
  backpressureSec: number;
  backpressureLimit: number;
  flushCooldown: number;
  boostSec: number;
  spawnTimer: number;
  spawnedCount: number;
  regime: "rag" | "cot" | "mix";
  regimeTitle: string;
  nextId: number;
  lastTip: string;
}

// ---------- G5: #40 8-Card HCCL Dual-Ring Probe Forensics & Prescription ----------

export type G5Rank = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface G5PrescriptionOption {
  id: "A" | "B" | "C" | "D";
  label: string;
  correct: boolean;
  feedback: string;
}

export interface G5RankTelemetry {
  rank: G5Rank;
  isCulprit: boolean;
  firstErrMs: number;
  opCode: string;
  waitHint: string;
  waitTargetRank: G5Rank;
  hbmPct: number;
  freqMhz: number;
  tempC: number;
  roceDropPct: number;
}

export interface G5IncidentCase {
  caseIndex: 0 | 1 | 2;
  title: string;
  symptomBanner: string;
  culprit: G5Rank;
  ranks: G5RankTelemetry[];
  options: [G5PrescriptionOption, G5PrescriptionOption, G5PrescriptionOption, G5PrescriptionOption];
}

export interface G5State {
  caseIndex: 0 | 1 | 2;
  incident: G5IncidentCase;
  probedRanks: G5Rank[];
  selectedRank: G5Rank | null;
  probesLeft: number;
  maxProbes: 4;
  roundTimeLeft: number;
  pulseAge: number;
  solvedFlash: number;
  lastFeedback: string;
  lastFeedbackTone: "info" | "warn" | "jade";
  casesSolved: number;
}

export interface WorkbenchGameState {
  levelId: ArcadeLevelId;
  phase: ArcadePhase;
  paused: boolean;
  elapsedSec: number;
  hearts: number;
  maxHearts: number;
  score: number;
  combo: number;
  bestCombo: number;
  stars: StarCount;
  wave: 1 | 2 | 3;
  goalDone: number;
  goalTotal: number;
  shake: number;
  hitstop: number;
  failReason: string;
  events: { seq: number; sfx: WorkbenchSfxKind }[];
  nextEventSeq: number;
  nextPopupId: number;
  particles: WbParticle[];
  popups: WbPopup[];
  g1: G1State;
  g2: G2State;
  g3: G3State;
  g4: G4State;
  g5: G5State;
}

export type WorkbenchAction =
  | { type: "start" }
  | { type: "restart" }
  | { type: "toggle-pause" }
  | { type: "g1-admit"; queueIndex?: number }
  | { type: "g1-select-seq"; seqId: number }
  | { type: "g1-swap-out"; seqId?: number }
  | { type: "g1-swap-in" }
  | { type: "g1-recompute"; seqId?: number }
  | { type: "g2-set-budget"; budget: G2BudgetGear }
  | { type: "g2-toggle-gate" }
  | { type: "g2-prioritize-raft"; raftId: number }
  | { type: "g3-fast-hit" }
  | { type: "g3-admit-cache" }
  | { type: "g3-bypass" }
  | { type: "g3-toggle-pin"; slotIndex: 0 | 1 | 2 | 3 }
  | { type: "g3-evict-slot"; slotIndex: 0 | 1 | 2 | 3 }
  | { type: "g4-toggle-node"; nodeId: 0 | 1 | 2 | 3 }
  | { type: "g4-rdma-flush" }
  | { type: "g5-probe-rank"; rank: G5Rank }
  | { type: "g5-apply-prescription"; optionId: "A" | "B" | "C" | "D" };

const G1_PALETTE = ["#20B5A4", "#E29534", "#9B59C8", "#3D8CE0", "#D95D75", "#6BA839"] as const;
const G1_TEMPLATES: readonly { label: string; prefill: number; target: number; interval: number }[] = [
  { label: "长文摘要", prefill: 3, target: 6, interval: 1.9 },
  { label: "代码补全", prefill: 2, target: 4, interval: 1.8 },
  { label: "财报问答", prefill: 3, target: 6, interval: 2.0 },
  { label: "多轮对话", prefill: 2, target: 5, interval: 1.9 },
  { label: "SQL 生成", prefill: 2, target: 4, interval: 1.75 },
  { label: "深度推理", prefill: 3, target: 6, interval: 2.05 },
];

export const G3_PREFIX_META: Record<
  PrefixIcon,
  { label: string; short: string; promptK: number; color: string; hot: boolean }
> = {
  cust: { label: "客服母版 2K", short: "客服 2K", promptK: 2, color: "#E29534", hot: true },
  fin: { label: "财报库 4K", short: "财报 4K", promptK: 4, color: "#159E8E", hot: true },
  sql: { label: "SQL 少样本 3K", short: "SQL 3K", promptK: 3, color: "#3B82D6", hot: true },
  agent: { label: "Agent 工具 3K", short: "Agent 3K", promptK: 3, color: "#9C52C9", hot: true },
  noise: { label: "随机闲聊 1K", short: "闲聊 1K", promptK: 1, color: "#7D8793", hot: false },
};

// Scripted 18-request G3 workload: clear hot prefix bursts + interspersed one-off Noise traps!
// Naive LRU caching Noise evicts hot fin/cust/sql prefixes and overheats the Furnace.
const G3_SCRIPT: readonly PrefixIcon[] = [
  "fin",
  "noise",
  "fin",
  "cust",
  "noise",
  "fin",
  "noise",
  "cust",
  "sql",
  "noise",
  "fin",
  "sql",
  "noise",
  "agent",
  "sql",
  "agent",
  "noise",
  "agent",
];

function buildG5Case(caseIndex: 0 | 1 | 2): G5IncidentCase {
  const configs: readonly {
    title: string;
    symptomBanner: string;
    culprit: G5Rank;
    opCulprit: string;
    opVictim: string;
    culpritMetrics: { hbm: number; freq: number; temp: number; drop: number };
    options: [G5PrescriptionOption, G5PrescriptionOption, G5PrescriptionOption, G5PrescriptionOption];
  }[] = [
    {
      title: "案卷 #1 · ACLGraph 录图显存峰值 OOM",
      symptomBanner: "8 卡双环同时报警 EI0006 超时！用 4 枚探针溯源 0ms 真凶并下处方",
      culprit: 3,
      opCulprit: "ACL_ERROR_RT_MEMORY_ALLOC (ACLGraph 录图峰值)",
      opVictim: "EI0006 HCCL_ALLREDUCE_TIMEOUT (受害等待)",
      culpritMetrics: { hbm: 99.6, freq: 1800, temp: 66, drop: 0 },
      options: [
        {
          id: "A",
          label: "调低 --gpu-memory-utilization (0.95→0.88) 留足录图余量",
          correct: true,
          feedback: "精准命中！Rank 3 在 ACLGraph 录图瞬间冲爆 99.6% HBM，留出余量即可 8 卡复明！",
        },
        {
          id: "B",
          label: "盲目调大 HCCL_EXEC_TIMEOUT=3600 放宽通信超时",
          correct: false,
          feedback: "误诊！其余 7 卡报 EI0006 只是苦等死掉的 Rank 3，加大超时只会死等更久！",
        },
        {
          id: "C",
          label: "更换跨机柜 RoCE 光模块并重配 PFC/ECN",
          correct: false,
          feedback: "方向错误！Rank 3 RoCE 丢包率为 0%，根因是显存 99.6% OOM 而非光口丢包。",
        },
        {
          id: "D",
          label: "隔离热降频慢卡并检修液冷散热阀",
          correct: false,
          feedback: "方向错误！各卡主频均稳定 1800MHz 且温度 66°C 正常，并非热降频故障。",
        },
      ],
    },
    {
      title: "案卷 #2 · 单卡高温降频 680MHz 慢卡拖垮全环",
      symptomBanner: "全环 AllReduce 吞吐暴跌 60% 并触发慢卡告警！找出木桶短板卡",
      culprit: 6,
      opCulprit: "NPU_THERMAL_THROTTLE (液冷阀堵塞降频 680MHz)",
      opVictim: "HCCL_ALLREDUCE_WAIT_STRAGGLER (空等慢卡同步)",
      culpritMetrics: { hbm: 75.2, freq: 680, temp: 94, drop: 0 },
      options: [
        {
          id: "A",
          label: "降低 --gpu-memory-utilization 腾出更多显存",
          correct: false,
          feedback: "误诊！Rank 6 显存仅 75.2% 十分充裕，降显存治不了 94°C 高温降频到 680MHz！",
        },
        {
          id: "B",
          label: "摘除过热降频 Rank 6 并修复液冷散热链路",
          correct: true,
          feedback: "神探破案！同步 AllReduce 受制于最慢单卡，摘除 680MHz 高温卡立刻恢复全环吞吐！",
        },
        {
          id: "C",
          label: "盲目调大 HCCL_EXEC_TIMEOUT 容忍长尾拖延",
          correct: false,
          feedback: "误诊！调大超时等于放任单卡 680MHz 把其余 7 张满频卡拖死在同一节拍上！",
        },
        {
          id: "D",
          label: "关闭 Radix Prefix Caching 减少哈希查找",
          correct: false,
          feedback: "无关项！本次告警根因是硬件 94°C 过热降频，与前缀缓存无关。",
        },
      ],
    },
    {
      title: "案卷 #3 · 跨机柜 RoCE 光模块丢包重传风暴",
      symptomBanner: "跨机柜 Ring AllReduce 集体卡死在 RDMA ACK！定位劣化光口",
      culprit: 5,
      opCulprit: "ROCE_PFC_PAUSE_STORM (光口 -19.2dBm / 丢包 14.8%)",
      opVictim: "HCCL_RDMA_ACK_TIMEOUT (等待环网重传确认)",
      culpritMetrics: { hbm: 77.4, freq: 1800, temp: 64, drop: 14.8 },
      options: [
        {
          id: "A",
          label: "更换 Rank 5 劣化 RoCE 光模块并核查 PFC/ECN 无损队列",
          correct: true,
          feedback: "完美收官！Rank 5 光口劣化触发 14.8% 丢包重传风暴，换模块修链路即全环恢复！",
        },
        {
          id: "B",
          label: "重启 8 卡 vLLM 进程并把 HCCL_EXEC_TIMEOUT 翻倍",
          correct: false,
          feedback: "误诊！光模块物理层 -19.2dBm 劣化导致 14.8% 丢包，重启进程或加超时会立刻复发！",
        },
        {
          id: "C",
          label: "调小 --max-num-batched-tokens 限制 Prefill 批次",
          correct: false,
          feedback: "方向错误！瓶颈不在计算队列，而在 Rank 5 的跨机柜 RDMA 通信丢包层。",
        },
        {
          id: "D",
          label: "调低 --gpu-memory-utilization 开启 CPU Swap",
          correct: false,
          feedback: "方向错误！各卡 HBM 仅占 77% 完全健康，开启 Swap 无法修复光口丢包。",
        },
      ],
    },
  ];
  const cfg = configs[caseIndex]!;
  const culprit = cfg.culprit;
  const ranks: G5RankTelemetry[] = [];
  for (let r = 0; r < 8; r++) {
    const rank = r as G5Rank;
    const isCulprit = rank === culprit;
    const cwDist = (culprit - rank + 8) % 8;
    const ccwDist = (rank - culprit + 8) % 8;
    const minDist = Math.min(cwDist, ccwDist);
    const goCw = cwDist <= ccwDist;
    const nextHop = ((rank + (goCw ? 1 : 7)) % 8) as G5Rank;
    const waitHint = isCulprit
      ? "⚡ 0ms 首错源头 · 全环都在等我!"
      : minDist === 1
        ? `直连下游 R${culprit} 失联无响应!`
        : goCw
          ? `顺时针 ↻ 阻塞 (经 R${nextHop} 指向下游 ${minDist} 跳)`
          : `逆时针 ↺ 阻塞 (经 R${nextHop} 指向下游 ${minDist} 跳)`;
    ranks.push({
      rank,
      isCulprit,
      firstErrMs: isCulprit ? 0 : 1280 + minDist * 310 + ((rank * 47) % 130),
      opCode: isCulprit ? cfg.opCulprit : cfg.opVictim,
      waitHint,
      waitTargetRank: isCulprit ? rank : nextHop,
      hbmPct: isCulprit ? cfg.culpritMetrics.hbm : 76 + ((rank * 3) % 9),
      freqMhz: isCulprit ? cfg.culpritMetrics.freq : 1800,
      tempC: isCulprit ? cfg.culpritMetrics.temp : 61 + (rank % 6),
      roceDropPct: isCulprit ? cfg.culpritMetrics.drop : 0,
    });
  }
  return {
    caseIndex,
    title: cfg.title,
    symptomBanner: cfg.symptomBanner,
    culprit,
    ranks,
    options: cfg.options,
  };
}

function wbEmit(s: WorkbenchGameState, sfx: WorkbenchSfxKind) {
  s.events.push({ seq: s.nextEventSeq++, sfx });
  if (s.events.length > 24) s.events.shift();
}

function wbPopup(s: WorkbenchGameState, x: number, y: number, text: string, tone: WbPopup["tone"]) {
  s.popups.push({
    id: s.nextPopupId++,
    x: Math.max(76, Math.min(WB_W - 76, x)),
    y: Math.max(46, Math.min(WB_H - 36, y)),
    text,
    tone,
    age: 0,
    ttl: 1.05,
  });
  if (s.popups.length > 10) s.popups.shift();
}

function wbBurst(s: WorkbenchGameState, x: number, y: number, color: string, count = 12) {
  for (let i = 0; i < count; i++) {
    const a = (Math.PI * 2 * i) / count + ((s.nextPopupId * 17 + i * 29) % 10) * 0.06;
    const sp = 42 + ((i * 37) % 78);
    s.particles.push({
      x,
      y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - 24,
      age: 0,
      ttl: 0.42 + (i % 4) * 0.08,
      size: 3 + (i % 3),
      color,
    });
  }
  if (s.particles.length > 100) s.particles.splice(0, s.particles.length - 100);
}

function wbAward(s: WorkbenchGameState, x: number, y: number, pts: number, label: string, perfect = false) {
  s.combo += 1;
  s.bestCombo = Math.max(s.bestCombo, s.combo);
  const mult = Math.min(4, 1 + Math.floor(s.combo / 3));
  s.score += pts * mult;
  wbPopup(s, x, y, `${label} +${pts * mult}`, perfect ? "gold" : "jade");
  wbBurst(s, x, y, perfect ? "#F4C24D" : "#22B8A6", perfect ? 16 : 10);
  wbEmit(s, perfect ? "perfect" : s.combo >= 3 && s.combo % 3 === 0 ? "combo" : "slot");
}

function wbHurt(s: WorkbenchGameState, x: number, y: number, reason: string) {
  s.combo = 0;
  s.hearts = Math.max(0, s.hearts - 1);
  s.shake = 0.28;
  s.hitstop = 0.05;
  wbPopup(s, x, y, reason, "danger");
  wbBurst(s, x, y, "#E0483E", 16);
  if (s.hearts <= 0) {
    s.phase = "gameover";
    s.failReason = `GAME OVER · ${reason}`;
    wbEmit(s, "gameover");
  } else {
    wbEmit(s, "hurt");
  }
}

function checkWbVictory(s: WorkbenchGameState) {
  if (s.phase !== "running") return;
  if (s.goalDone >= s.goalTotal) {
    s.phase = "victory";
    s.score += s.hearts * 250;
    const minCombo = s.levelId === 5 ? 3 : 4;
    const hitRateOk = s.levelId !== 3 || s.g3.hits / Math.max(1, s.g3.hits + s.g3.misses) >= 0.7;
    s.stars = s.hearts >= 3 && s.bestCombo >= minCombo && hitRateOk ? 3 : s.hearts >= 2 ? 2 : 1;
    wbEmit(s, "victory");
  }
}

function g1FreeCount(g1: G1State): number {
  let n = 0;
  for (const c of g1.cells) if (c.seqId === null) n += 1;
  return n;
}

function g1SwapUsed(g1: G1State): number {
  let n = 0;
  for (const s of g1.swapSlots) n += s.pages;
  return n;
}

function g1AllocPages(g1: G1State, seqId: number, label: string, color: string, count: number): boolean {
  if (g1FreeCount(g1) < count) return false;
  let rem = count;
  for (const c of g1.cells) {
    if (c.seqId === null && rem > 0) {
      c.seqId = seqId;
      c.label = label.slice(0, 2);
      c.color = color;
      c.flash = 0.55;
      rem -= 1;
    }
  }
  return true;
}

function g1ReleaseSeqPages(g1: G1State, seqId: number): number {
  let freed = 0;
  for (const c of g1.cells) {
    if (c.seqId === seqId) {
      c.seqId = null;
      c.label = "";
      c.color = "";
      c.flash = 0.45;
      freed += 1;
    }
  }
  return freed;
}

function g1SyncBaseline(g1: G1State, seqId: number, needed: number, release = false) {
  if (release) {
    for (let i = 0; i < g1.baselineBlocks.length; i++) {
      if (g1.baselineBlocks[i] === seqId) g1.baselineBlocks[i] = null;
    }
  } else {
    // Traditional contiguous allocator tries to find `needed` consecutive free blocks
    let run = 0;
    let start = -1;
    for (let i = 0; i < g1.baselineBlocks.length; i++) {
      if (g1.baselineBlocks[i] === null) {
        run += 1;
        if (run === needed) {
          start = i - needed + 1;
          break;
        }
      } else {
        run = 0;
      }
    }
    if (start >= 0) {
      for (let i = start; i < start + needed; i++) g1.baselineBlocks[i] = seqId;
    } else {
      g1.baselineOomCount += 1;
    }
  }
  let used = 0;
  for (const b of g1.baselineBlocks) if (b !== null) used += 1;
  g1.baselineUtilPct = Math.round((used / g1.baselineBlocks.length) * 100);
}

function g1MakeQueuedReq(id: number): G1QueuedReq {
  const t = G1_TEMPLATES[(id - 1) % G1_TEMPLATES.length]!;
  return {
    id,
    label: t.label,
    color: G1_PALETTE[(id - 1) % G1_PALETTE.length]!,
    prefillPages: t.prefill,
    targetPages: t.target,
    patience: 15,
    maxPatience: 15,
  };
}

function makeG1(): G1State {
  const cells: G1Cell[] = [];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 6; col++) {
      cells.push({ row, col, seqId: null, color: "", label: "", flash: 0 });
    }
  }
  const baselineBlocks: (number | null)[] = new Array<number | null>(24).fill(null);
  // Pre-seed fragmentation in baseline comparator (simulating prior completed holes)
  for (const idx of [1, 2, 6, 7, 11, 12, 17, 18, 22]) baselineBlocks[idx] = -1;

  const g1: G1State = {
    cols: 6,
    rows: 4,
    cells,
    active: [],
    queue: [],
    swapSlots: [],
    swapCapacity: 4,
    selectedSeqId: null,
    deadlockSec: 0,
    deadlockLimit: 4.8,
    spawnTimer: 2.2,
    nextSeqId: 1,
    preemptCount: 0,
    swapInCount: 0,
    recomputeCount: 0,
    baselineBlocks,
    baselineOomCount: 1,
    baselineUtilPct: 38,
    lastTip: "请求解码时每 2 秒动态 +1 页！显存吃紧时果断 [S]换出短序列 放行快完成的序列",
  };

  // Start with 4 active sequences already decoding (14/24 pages used -> real KV pressure!)
  const seeds: readonly { label: string; pages: number; target: number; color: string; grow: number }[] = [
    { label: "长文摘要", pages: 4, target: 6, color: G1_PALETTE[0], grow: 1.85 },
    { label: "代码补全", pages: 4, target: 6, color: G1_PALETTE[1], grow: 1.95 },
    { label: "财报问答", pages: 3, target: 6, color: G1_PALETTE[2], grow: 1.9 },
    { label: "多轮对话", pages: 3, target: 6, color: G1_PALETTE[3], grow: 2.0 },
  ];
  for (const seed of seeds) {
    const id = g1.nextSeqId++;
    g1AllocPages(g1, id, seed.label, seed.color, seed.pages);
    g1.active.push({
      id,
      label: seed.label,
      color: seed.color,
      pages: seed.pages,
      targetPages: seed.target,
      growTimer: 0.4,
      growInterval: seed.grow,
      starved: false,
    });
  }
  g1.selectedSeqId = g1.active[3]?.id ?? null;
  g1.queue.push(
    g1MakeQueuedReq(g1.nextSeqId++),
    g1MakeQueuedReq(g1.nextSeqId++),
    g1MakeQueuedReq(g1.nextSeqId++),
  );
  return g1;
}

export function g2ComputeStepTelemetry(
  budget: G2BudgetGear,
  activeDecodes: number,
  prefillTokens: number,
): { stepLatencyMs: number; mfuPct: number } {
  const d = Math.max(0, activeDecodes);
  if (prefillTokens <= 0) {
    return {
      stepLatencyMs: Math.round(9 + d * 1.5),
      mfuPct: Math.min(35, 10 + d * 4),
    };
  }
  const chunks = prefillTokens / 256;
  const stepLatencyMs = Math.round(9 + d * 1.3 + chunks * (2.6 + d * 2.3));
  const mfuPct = Math.min(98, Math.round(14 + Math.min(budget, prefillTokens) * 0.042 + d * 1.2));
  return { stepLatencyMs, mfuPct };
}

function makeG2(): G2State {
  const boats: G2DecodeBoat[] = [
    { id: 1, x: 90, y: 292, speed: 62, jitter: 0 },
    { id: 2, x: 250, y: 318, speed: 68, jitter: 0 },
    { id: 3, x: 430, y: 296, speed: 64, jitter: 0 },
  ];
  const firstRaft: G2PrefillRaft = {
    id: 10,
    label: "RAG 2K",
    tokensTotal: 2048,
    tokensDone: 0,
    ttftElapsed: 0,
    ttftLimit: 11.5,
    x: 240,
    done: false,
  };
  return {
    budget: 512,
    stepTimer: 0,
    stepInterval: 0.65,
    stepLatencyMs: 31,
    displayLatencyMs: 31,
    tpotRedlineMs: 50,
    mfuPct: 48,
    tpotStress: 0,
    activeDecodes: 3,
    targetDecodes: 3,
    gateRemaining: 0,
    gateCooldown: 0,
    priorityRaftId: firstRaft.id,
    rafts: [firstRaft],
    boats,
    spawnTimer: 2.2,
    waveIndex: 1,
    waveTitle: "W1 均衡混跑 · 调 512~1024 稳守 50ms",
    raftsSpawned: 1,
    nextId: 11,
    highMfuSteps: 0,
    lastTip: "按 [1..4] 切 Token 预算档位！解码多时降档防 TPOT 爆红，8K RAG 潮升档提 MFU 防 TTFT 超时",
  };
}

function g3MakeReq(id: number, prefix: PrefixIcon): G3IncomingReq {
  const meta = G3_PREFIX_META[prefix];
  return {
    id,
    prefix,
    label: meta.label,
    promptK: meta.promptK,
    timer: 7.2,
    maxTimer: 7.2,
  };
}

function makeG3(): G3State {
  const slots: [G3CacheSlot, G3CacheSlot, G3CacheSlot, G3CacheSlot] = [
    { slotIndex: 0, prefix: "cust", pinned: false, lastUsedStep: 1, hitCount: 0, flash: 0 },
    { slotIndex: 1, prefix: null, pinned: false, lastUsedStep: 0, hitCount: 0, flash: 0 },
    { slotIndex: 2, prefix: null, pinned: false, lastUsedStep: 0, hitCount: 0, flash: 0 },
    { slotIndex: 3, prefix: null, pinned: false, lastUsedStep: 0, hitCount: 0, flash: 0 },
  ];
  const all = G3_SCRIPT.map((p, idx) => g3MakeReq(idx + 1, p));
  const current = all[0] ?? null;
  const forecast = all.slice(1);
  return {
    slots,
    maxPins: 2,
    current,
    forecast,
    furnaceHeat: 22,
    stepCounter: 2,
    hits: 0,
    misses: 0,
    noiseBypassed: 0,
    noisePolluted: 0,
    tokensSavedK: 0,
    processed: 0,
    nextId: all.length + 1,
    lastTip: "盯紧上方 5 路预告！命中按 [Space] 直通，热点按 [A] 入槽并 [1..4] Pin 锁，闲聊按 [B] 旁路不缓存",
  };
}

function g4MakeReq(id: number, spawnedIdx: number): G4QueuedReq {
  // 1..6: Long-Doc RAG (heavy Prefill, light Decode -> 3P:1D)
  // 7..12: Deep CoT (short Prefill, heavy Decode -> 1P:3D)
  // 13..18: Mixed Burst (alternating -> 2P:2D / 1P:3D)
  if (spawnedIdx < 6) {
    return {
      id,
      label: `RAG长文 #${id}`,
      regime: "rag",
      prefillSec: 3.3,
      decodeSec: 1.05,
      patience: 14,
      maxPatience: 14,
    };
  }
  if (spawnedIdx < 12) {
    return {
      id,
      label: `深度CoT #${id}`,
      regime: "cot",
      prefillSec: 0.95,
      decodeSec: 3.85,
      patience: 14,
      maxPatience: 14,
    };
  }
  const isRag = spawnedIdx % 2 === 0;
  return {
    id,
    label: isRag ? `混合RAG #${id}` : `混合CoT #${id}`,
    regime: "mix",
    prefillSec: isRag ? 2.5 : 1.1,
    decodeSec: isRag ? 1.5 : 3.2,
    patience: 14,
    maxPatience: 14,
  };
}

function makeG4(): G4State {
  const nodes: [G4Node, G4Node, G4Node, G4Node] = [
    {
      id: 0,
      role: "P",
      drainingSec: 0,
      pendingRole: null,
      busyJobId: null,
      busyLabel: "",
      jobElapsed: 0,
      jobDuration: 1,
      stalled: false,
    },
    {
      id: 1,
      role: "P",
      drainingSec: 0,
      pendingRole: null,
      busyJobId: null,
      busyLabel: "",
      jobElapsed: 0,
      jobDuration: 1,
      stalled: false,
    },
    {
      id: 2,
      role: "P",
      drainingSec: 0,
      pendingRole: null,
      busyJobId: null,
      busyLabel: "",
      jobElapsed: 0,
      jobDuration: 1,
      stalled: false,
    },
    {
      id: 3,
      role: "D",
      drainingSec: 0,
      pendingRole: null,
      busyJobId: null,
      busyLabel: "",
      jobElapsed: 0,
      jobDuration: 1,
      stalled: false,
    },
  ];
  return {
    nodes,
    queue: [g4MakeReq(1, 0), g4MakeReq(2, 1)],
    rdmaBus: [],
    rdmaCapacity: 4,
    backpressureActive: false,
    backpressureSec: 0,
    backpressureLimit: 4.5,
    flushCooldown: 0,
    boostSec: 0,
    spawnTimer: 1.6,
    spawnedCount: 2,
    regime: "rag",
    regimeTitle: "W1 长文档 RAG 潮 · 推荐 3P:1D",
    nextId: 3,
    lastTip: "点击或按 [1..4] 重构节点角色 (1.8s 优雅排空)！CoT 潮若不切 1P:3D 会触发 RDMA 4/4 背压锁死",
  };
}

function makeG5(): G5State {
  return {
    caseIndex: 0,
    incident: buildG5Case(0),
    probedRanks: [],
    selectedRank: null,
    probesLeft: 4,
    maxProbes: 4,
    roundTimeLeft: 48,
    pulseAge: 0,
    solvedFlash: 0,
    lastFeedback: "8 卡全环同时告警！点击任意灯塔 (或按 1..8) 释放 4 枚探针，按等待箭头溯源 0ms 真凶",
    lastFeedbackTone: "info",
    casesSolved: 0,
  };
}

const WB_GOALS: Record<ArcadeLevelId, number> = {
  1: 10,
  2: 12,
  3: 16,
  4: 18,
  5: 3,
};

export function createWorkbenchGame(levelId: ArcadeLevelId, autoStart = false): WorkbenchGameState {
  return {
    levelId,
    phase: autoStart ? "running" : "ready",
    paused: false,
    elapsedSec: 0,
    hearts: 3,
    maxHearts: 3,
    score: 0,
    combo: 0,
    bestCombo: 0,
    stars: 0,
    wave: 1,
    goalDone: 0,
    goalTotal: WB_GOALS[levelId],
    shake: 0,
    hitstop: 0,
    failReason: "",
    events: [],
    nextEventSeq: 1,
    nextPopupId: 1,
    particles: [],
    popups: [],
    g1: makeG1(),
    g2: makeG2(),
    g3: makeG3(),
    g4: makeG4(),
    g5: makeG5(),
  };
}

function g3Advance(s: WorkbenchGameState) {
  s.g3.processed += 1;
  s.goalDone = Math.min(s.goalTotal, s.g3.processed);
  s.wave = s.goalDone >= 11 ? 3 : s.goalDone >= 6 ? 2 : 1;
  const next = s.g3.forecast.shift() ?? null;
  s.g3.current = next;
  if (!next && s.phase === "running") {
    s.goalDone = s.goalTotal;
    checkWbVictory(s);
  } else {
    checkWbVictory(s);
  }
}

function g3InsertIntoCache(
  g3: G3State,
  prefix: Exclude<PrefixIcon, "noise">,
): {
  slotIndex: number;
  evicted: Exclude<PrefixIcon, "noise"> | null;
} {
  // Check empty slot first
  for (const sl of g3.slots) {
    if (sl.prefix === null) {
      sl.prefix = prefix;
      sl.pinned = false;
      sl.lastUsedStep = g3.stepCounter++;
      sl.hitCount = 0;
      sl.flash = 0.65;
      return { slotIndex: sl.slotIndex, evicted: null };
    }
  }
  // Evict oldest unpinned LRU slot
  let victim = g3.slots[0];
  let oldest = Number.POSITIVE_INFINITY;
  for (const sl of g3.slots) {
    if (!sl.pinned && sl.lastUsedStep < oldest) {
      oldest = sl.lastUsedStep;
      victim = sl;
    }
  }
  const evicted = victim.prefix;
  victim.prefix = prefix;
  victim.lastUsedStep = g3.stepCounter++;
  victim.hitCount = 0;
  victim.flash = 0.65;
  return { slotIndex: victim.slotIndex, evicted };
}

function g3PolluteLruWithNoise(g3: G3State): Exclude<PrefixIcon, "noise"> | null {
  g3.noisePolluted += 1;
  // Noise evicts the oldest unpinned cached hot prefix (classic LRU thrashing!)
  let victim: G3CacheSlot | null = null;
  let oldest = Number.POSITIVE_INFINITY;
  for (const sl of g3.slots) {
    if (sl.prefix !== null && !sl.pinned && sl.lastUsedStep < oldest) {
      oldest = sl.lastUsedStep;
      victim = sl;
    }
  }
  if (victim) {
    const evicted = victim.prefix;
    victim.prefix = null;
    victim.hitCount = 0;
    victim.flash = 0.7;
    return evicted;
  }
  return null;
}

function g3ApplyFurnaceHeat(s: WorkbenchGameState, delta: number, x: number, y: number) {
  s.g3.furnaceHeat = Math.max(0, Math.min(100, s.g3.furnaceHeat + delta));
  if (s.g3.furnaceHeat >= 100) {
    s.g3.furnaceHeat = 54;
    wbHurt(s, x, y, "Prefill 研磨炉 100% 过热熔断!");
  }
}

export function applyWorkbenchAction(prev: WorkbenchGameState, action: WorkbenchAction): WorkbenchGameState {
  if (action.type === "restart") return createWorkbenchGame(prev.levelId, true);
  const s: WorkbenchGameState = structuredClone(prev);

  if (action.type === "start") {
    if (s.phase === "ready") {
      s.phase = "running";
      wbEmit(s, "switch");
    }
    return s;
  }
  if (action.type === "toggle-pause") {
    if (s.phase === "running") {
      s.paused = !s.paused;
      wbEmit(s, "click");
    }
    return s;
  }
  if (s.phase !== "running" || s.paused) return s;

  // ---------- G1: PagedAttention Dynamic KV & Preemption ----------
  if (s.levelId === 1) {
    if (action.type === "g1-select-seq") {
      if (s.g1.active.some((a) => a.id === action.seqId)) {
        s.g1.selectedSeqId = action.seqId;
        wbEmit(s, "click");
      }
      return s;
    }
    if (action.type === "g1-admit") {
      const idx = action.queueIndex ?? 0;
      const req = s.g1.queue[idx];
      if (!req) return s;
      const free = g1FreeCount(s.g1);
      if (free < req.prefillPages) {
        wbEmit(s, "jam");
        s.shake = 0.14;
        wbPopup(s, 320, 120, `显存仅余 ${free} 页! 先 [S]换出 或 [X]重算`, "danger");
        s.g1.lastTip = "显存不足！先选中一个短序列按 [S] 换出至 CPU 或 [X] 重算抢占腾出空间";
        return s;
      }
      s.g1.queue.splice(idx, 1);
      g1AllocPages(s.g1, req.id, req.label, req.color, req.prefillPages);
      g1SyncBaseline(s.g1, req.id, req.targetPages, false);
      const t = G1_TEMPLATES[(req.id - 1) % G1_TEMPLATES.length]!;
      s.g1.active.push({
        id: req.id,
        label: req.label,
        color: req.color,
        pages: req.prefillPages,
        targetPages: req.targetPages,
        growTimer: 0,
        growInterval: t.interval,
        starved: false,
      });
      if (s.g1.selectedSeqId === null) s.g1.selectedSeqId = req.id;
      wbPopup(s, 330, 160, `分页散装入池 +${req.prefillPages} 页`, "jade");
      wbEmit(s, "slot");
      return s;
    }
    if (action.type === "g1-swap-out") {
      const pick =
        (action.seqId !== undefined ? s.g1.active.find((a) => a.id === action.seqId) : undefined) ??
        s.g1.active.find((a) => a.id === s.g1.selectedSeqId) ??
        [...s.g1.active].sort((a, b) => a.pages - b.pages)[0];
      if (!pick) {
        wbEmit(s, "warn");
        return s;
      }
      const swapUsed = g1SwapUsed(s.g1);
      if (swapUsed + pick.pages > s.g1.swapCapacity) {
        wbEmit(s, "jam");
        wbPopup(s, 540, 290, `CPU 换出区满(${swapUsed}/4)! 可选短序列或 [X]重算`, "danger");
        s.g1.lastTip = `CPU 换出区容量仅 4 页 (${swapUsed}/4)，请换出 <=${4 - swapUsed} 页的短序列，或按 [X] 重算抢占`;
        return s;
      }
      const freed = g1ReleaseSeqPages(s.g1, pick.id);
      s.g1.active = s.g1.active.filter((a) => a.id !== pick.id);
      s.g1.swapSlots.push({
        id: pick.id,
        label: pick.label,
        color: pick.color,
        pages: pick.pages,
        targetPages: pick.targetPages,
        growInterval: pick.growInterval,
        swapCooldown: 0.7,
      });
      s.g1.selectedSeqId = s.g1.active[0]?.id ?? null;
      s.g1.deadlockSec = Math.max(0, s.g1.deadlockSec - 2.6);
      s.g1.preemptCount += 1;
      const clutch = g1FreeCount(s.g1) <= freed + 2;
      wbAward(s, 520, 250, clutch ? 85 : 40, `Swap-Out 换出省 ${freed} 页`, clutch);
      s.g1.lastTip = `已换出 ${pick.label} (${freed}页)！等高进度序列完工释页后再按 [W] Swap-In 换回`;
      return s;
    }
    if (action.type === "g1-swap-in") {
      const first = s.g1.swapSlots[0];
      if (!first) {
        wbEmit(s, "warn");
        return s;
      }
      if (first.swapCooldown > 0) {
        wbEmit(s, "warn");
        wbPopup(s, 520, 260, "PCIe 换出传输中…稍候", "gold");
        return s;
      }
      const free = g1FreeCount(s.g1);
      if (free < first.pages) {
        wbEmit(s, "jam");
        wbPopup(s, 420, 220, `需 ${first.pages} 空页才能换回 (仅 ${free})`, "danger");
        return s;
      }
      s.g1.swapSlots.shift();
      g1AllocPages(s.g1, first.id, first.label, first.color, first.pages);
      s.g1.active.push({
        id: first.id,
        label: first.label,
        color: first.color,
        pages: first.pages,
        targetPages: first.targetPages,
        growTimer: 0,
        growInterval: first.growInterval,
        starved: false,
      });
      s.g1.swapInCount += 1;
      wbAward(s, 360, 200, 100, `Swap-In 换回 ${first.label}`, true);
      s.g1.lastTip = `${first.label} 已无缝换回 HBM 继续解码！`;
      return s;
    }
    if (action.type === "g1-recompute") {
      const pick =
        (action.seqId !== undefined ? s.g1.active.find((a) => a.id === action.seqId) : undefined) ??
        s.g1.active.find((a) => a.id === s.g1.selectedSeqId) ??
        [...s.g1.active].sort((a, b) => a.pages - b.pages)[0];
      if (!pick) return s;
      const freed = g1ReleaseSeqPages(s.g1, pick.id);
      g1SyncBaseline(s.g1, pick.id, pick.targetPages, true);
      s.g1.active = s.g1.active.filter((a) => a.id !== pick.id);
      s.g1.queue.unshift({
        id: pick.id,
        label: pick.label,
        color: pick.color,
        prefillPages: Math.min(2, pick.pages),
        targetPages: pick.targetPages,
        patience: 13,
        maxPatience: 13,
      });
      s.g1.selectedSeqId = s.g1.active[0]?.id ?? null;
      s.g1.deadlockSec = 0;
      s.g1.recomputeCount += 1;
      wbPopup(s, 320, 200, `Recompute 抢占释放 ${freed} 页 (不占CPU)`, "plum");
      wbEmit(s, "switch");
      s.g1.lastTip = `已重算抢占 ${pick.label} 释放 ${freed} 页，避免死锁 OOM！`;
      return s;
    }
    return s;
  }

  // ---------- G2: Chunked Prefill Budget Throttle ----------
  if (s.levelId === 2) {
    if (action.type === "g2-set-budget") {
      if (s.g2.budget !== action.budget) {
        s.g2.budget = action.budget;
        const activeRaft = s.g2.rafts.find((r) => !r.done);
        const prefillTok = activeRaft
          ? Math.min(activeRaft.tokensTotal - activeRaft.tokensDone, action.budget)
          : 0;
        const tel = g2ComputeStepTelemetry(action.budget, s.g2.activeDecodes, prefillTok);
        s.g2.stepLatencyMs = tel.stepLatencyMs;
        s.g2.mfuPct = tel.mfuPct;
        wbEmit(s, "switch");
        wbPopup(s, 320, 86, `Token 预算切换 → ${action.budget}`, tel.stepLatencyMs > 50 ? "danger" : "jade");
      }
      return s;
    }
    if (action.type === "g2-toggle-gate") {
      if (s.g2.gateCooldown > 0) {
        wbEmit(s, "warn");
        wbPopup(s, 140, 170, `准入闸冷却中 ${s.g2.gateCooldown.toFixed(1)}s`, "gold");
        return s;
      }
      s.g2.gateRemaining = 2.8;
      s.g2.gateCooldown = 7.5;
      s.g2.tpotStress = Math.max(0, s.g2.tpotStress - 32);
      wbPopup(s, 150, 175, "🚧 紧急准入闸落下! 保解码低延迟", "jade");
      wbEmit(s, "perfect");
      return s;
    }
    if (action.type === "g2-prioritize-raft") {
      const target = s.g2.rafts.find((r) => r.id === action.raftId && !r.done);
      if (target) {
        s.g2.priorityRaftId = target.id;
        wbPopup(s, target.x, 155, `优先切片 ${target.label}`, "gold");
        wbEmit(s, "click");
      }
      return s;
    }
    return s;
  }

  // ---------- G3: RadixAttention 4-Slot Pin & Hot/Cold Eviction ----------
  if (s.levelId === 3) {
    if (action.type === "g3-toggle-pin") {
      const slot = s.g3.slots[action.slotIndex];
      if (!slot.prefix) {
        wbEmit(s, "warn");
        return s;
      }
      if (slot.pinned) {
        slot.pinned = false;
        wbEmit(s, "click");
        wbPopup(s, 110 + action.slotIndex * 116, 175, `已解锁槽位 #${action.slotIndex + 1}`, "gold");
      } else {
        const pinnedCount = s.g3.slots.filter((sl) => sl.pinned).length;
        if (pinnedCount >= s.g3.maxPins) {
          wbEmit(s, "jam");
          wbPopup(s, 290, 175, `最多 Pin ${s.g3.maxPins} 槽! 先解锁冷前缀`, "danger");
          return s;
        }
        slot.pinned = true;
        slot.flash = 0.5;
        wbEmit(s, "switch");
        wbPopup(
          s,
          110 + action.slotIndex * 116,
          175,
          `🔒 Pin 锁住 ${G3_PREFIX_META[slot.prefix].short}`,
          "gold",
        );
      }
      return s;
    }
    if (action.type === "g3-evict-slot") {
      const slot = s.g3.slots[action.slotIndex];
      if (!slot.prefix) return s;
      const old = G3_PREFIX_META[slot.prefix].short;
      slot.prefix = null;
      slot.pinned = false;
      slot.hitCount = 0;
      slot.flash = 0.5;
      wbEmit(s, "switch");
      wbPopup(s, 110 + action.slotIndex * 116, 175, `已驱逐冷前缀 ${old}`, "plum");
      return s;
    }
    const cur = s.g3.current;
    if (!cur) return s;
    if (action.type === "g3-fast-hit") {
      const hitSlot = cur.prefix !== "noise" ? s.g3.slots.find((sl) => sl.prefix === cur.prefix) : undefined;
      if (!hitSlot) {
        s.shake = 0.14;
        wbEmit(s, "jam");
        g3ApplyFurnaceHeat(s, 10, 320, 295);
        wbPopup(s, 320, 295, "未命中缓存! 热点用 [A]入槽 · 闲聊用 [B]旁路", "danger");
        return s;
      }
      hitSlot.lastUsedStep = s.g3.stepCounter++;
      hitSlot.hitCount += 1;
      hitSlot.flash = 0.8;
      s.g3.hits += 1;
      s.g3.tokensSavedK += cur.promptK;
      g3ApplyFurnaceHeat(s, -5, 555, 250);
      wbAward(s, 310, 290, 150, `Radix 命中! 省 ${cur.promptK}K`, true);
      s.g3.lastTip = `命中 ${cur.label}！跳过 90% Prefill 重算，研磨炉几乎不升温`;
      g3Advance(s);
      return s;
    }
    if (action.type === "g3-admit-cache") {
      if (cur.prefix === "noise") {
        const evicted = g3PolluteLruWithNoise(s.g3);
        s.g3.misses += 1;
        g3ApplyFurnaceHeat(s, 22, 555, 250);
        wbEmit(s, "jam");
        s.combo = 0;
        wbPopup(
          s,
          310,
          290,
          evicted
            ? `⚠️ 闲聊污染 LRU! 挤掉 ${G3_PREFIX_META[evicted].short}`
            : "⚠️ 闲聊噪点污染缓存! 下次请按 [B]旁路",
          "danger",
        );
        s.g3.lastTip = "切忌缓存一次性闲聊！它会冲刷 LRU 挤掉后续高频业务前缀，请按 [B] 旁路";
        g3Advance(s);
        return s;
      }
      const already = s.g3.slots.find((sl) => sl.prefix === cur.prefix);
      if (already) {
        already.lastUsedStep = s.g3.stepCounter++;
        already.hitCount += 1;
        already.flash = 0.7;
        s.g3.hits += 1;
        s.g3.tokensSavedK += cur.promptK;
        g3ApplyFurnaceHeat(s, 4, 555, 250);
        wbAward(s, 310, 290, 120, `命中复用 ${cur.label}`, false);
      } else {
        const res = g3InsertIntoCache(s.g3, cur.prefix);
        s.g3.misses += 1;
        g3ApplyFurnaceHeat(s, 14 + cur.promptK * 3.5, 555, 250);
        wbEmit(s, "slot");
        wbPopup(
          s,
          110 + res.slotIndex * 116,
          225,
          res.evicted
            ? `入槽#${res.slotIndex + 1} (淘汰 ${G3_PREFIX_META[res.evicted].short})`
            : `入槽#${res.slotIndex + 1} · 可按 [${res.slotIndex + 1}] Pin`,
          "jade",
        );
        s.g3.lastTip = `${cur.label} 已写入槽位 #${res.slotIndex + 1}！若预告条里频繁出现，按 [${res.slotIndex + 1}] Pin 锁防淘汰`;
      }
      g3Advance(s);
      return s;
    }
    if (action.type === "g3-bypass") {
      if (cur.prefix === "noise") {
        s.g3.noiseBypassed += 1;
        g3ApplyFurnaceHeat(s, 4, 555, 250);
        wbAward(s, 310, 290, 110, "旁路闲聊 · 零污染!", true);
        s.g3.lastTip = "漂亮！一次性闲聊直接旁路，4 槽热前缀完好无损";
      } else {
        s.g3.misses += 1;
        g3ApplyFurnaceHeat(s, 16 + cur.promptK * 3, 555, 250);
        wbEmit(s, "warn");
        wbPopup(s, 310, 290, `旁路了热前缀 ${cur.label} (未缓存)`, "gold");
      }
      g3Advance(s);
      return s;
    }
    return s;
  }

  // ---------- G4: P/D Disaggregation xPyD Ratio & RDMA Backpressure ----------
  if (s.levelId === 4) {
    if (action.type === "g4-toggle-node") {
      const node = s.g4.nodes[action.nodeId];
      if (node.drainingSec > 0) {
        wbEmit(s, "warn");
        return s;
      }
      const nextRole: G4NodeRole = node.role === "P" ? "D" : "P";
      node.drainingSec = 1.8;
      node.pendingRole = nextRole;
      node.stalled = false;
      wbEmit(s, "switch");
      wbPopup(s, 170 + node.id * 112, 130, `Node ${node.id + 1} 排空切换 → ${nextRole}`, "gold");
      return s;
    }
    if (action.type === "g4-rdma-flush") {
      if (s.g4.flushCooldown > 0) {
        wbEmit(s, "warn");
        wbPopup(s, 320, 260, `RDMA QoS 冷却 ${s.g4.flushCooldown.toFixed(1)}s`, "gold");
        return s;
      }
      s.g4.flushCooldown = 5.0;
      s.g4.boostSec = 2.4;
      s.g4.backpressureSec = Math.max(0, s.g4.backpressureSec - 2.0);
      for (const pkt of s.g4.rdmaBus) {
        pkt.transit = 1;
        pkt.ready = true;
      }
      wbAward(s, 320, 262, 70, "RDMA 极速清道 · D 节点提速!", true);
      return s;
    }
    return s;
  }

  // ---------- G5: 8-Card HCCL Dual-Ring Probe Forensics ----------
  if (s.levelId === 5) {
    if (action.type === "g5-probe-rank") {
      const rank = action.rank;
      const tel = s.g5.incident.ranks[rank]!;
      const already = s.g5.probedRanks.includes(rank);
      s.g5.selectedRank = rank;
      if (already) {
        wbEmit(s, "click");
        s.g5.lastFeedback = `R${rank}: t=+${tel.firstErrMs}ms · ${tel.opCode} · ${tel.waitHint}`;
        s.g5.lastFeedbackTone = tel.isCulprit ? "jade" : "info";
        return s;
      }
      if (s.g5.probesLeft <= 0) {
        wbEmit(s, "warn");
        s.g5.lastFeedback = `探针已用完 (0/4)！已选中 R${rank}，请结合已探等待箭头直接选择处方 A/B/C/D`;
        s.g5.lastFeedbackTone = "warn";
        return s;
      }
      s.g5.probesLeft -= 1;
      s.g5.probedRanks.push(rank);
      if (tel.isCulprit) {
        wbEmit(s, "perfect");
        wbBurst(s, 320, 190, "#FF6454", 18);
        s.g5.lastFeedback = `⚡ 锁定 0ms 真凶 R${rank}! ${tel.opCode} (HBM ${tel.hbmPct}% / ${tel.freqMhz}MHz / 丢包 ${tel.roceDropPct}%) → 立即下达正确处方!`;
        s.g5.lastFeedbackTone = "jade";
      } else {
        wbEmit(s, "click");
        s.g5.lastFeedback = `探针 R${rank} (+${tel.firstErrMs}ms 受害卡): ${tel.waitHint}`;
        s.g5.lastFeedbackTone = "info";
      }
      return s;
    }
    if (action.type === "g5-apply-prescription") {
      if (s.g5.selectedRank === null) {
        wbEmit(s, "warn");
        s.g5.lastFeedback = "请先点击灯塔 (或按 1..8) 选中疑似真凶 Rank，再开具处方!";
        s.g5.lastFeedbackTone = "warn";
        return s;
      }
      const opt = s.g5.incident.options.find((o) => o.id === action.optionId);
      if (!opt) return s;
      const selTel = s.g5.incident.ranks[s.g5.selectedRank]!;
      if (s.g5.selectedRank !== s.g5.incident.culprit) {
        if (s.g5.probesLeft === 0) s.g5.probesLeft = 1;
        s.g5.lastFeedback = `抓错真凶！R${s.g5.selectedRank} 是 +${selTel.firstErrMs}ms 受害卡 (${selTel.waitHint})，已补发 1 枚紧急探针继续溯源！`;
        s.g5.lastFeedbackTone = "warn";
        wbHurt(s, 320, 175, `R${s.g5.selectedRank} 并非真凶! 顺等待链追查`);
        return s;
      }
      if (!opt.correct) {
        s.g5.lastFeedback = opt.feedback;
        s.g5.lastFeedbackTone = "warn";
        wbHurt(s, 320, 220, `处方 ${opt.id} 无效! 看清探针指标`);
        return s;
      }
      // Correct culprit + correct prescription!
      s.g5.casesSolved += 1;
      s.goalDone = s.g5.casesSolved;
      s.g5.solvedFlash = 1.1;
      wbAward(s, 320, 175, 300 + s.g5.probesLeft * 60, `破案 #${s.g5.caseIndex + 1} · 8卡复明!`, true);
      if (s.g5.caseIndex < 2) {
        const nextIdx = (s.g5.caseIndex + 1) as 1 | 2;
        s.g5.caseIndex = nextIdx;
        s.wave = (nextIdx + 1) as 2 | 3;
        s.g5.incident = buildG5Case(nextIdx);
        s.g5.probedRanks = [];
        s.g5.selectedRank = null;
        s.g5.probesLeft = 4;
        s.g5.roundTimeLeft = 48;
        s.g5.pulseAge = 0;
        s.g5.lastFeedback = `${opt.feedback} — 新案卷已触发：${s.g5.incident.title}`;
        s.g5.lastFeedbackTone = "jade";
      } else {
        s.g5.lastFeedback = opt.feedback;
        s.g5.lastFeedbackTone = "jade";
        checkWbVictory(s);
      }
      return s;
    }
  }
  return s;
}

export function stepWorkbenchGame(prev: WorkbenchGameState, rawDtSec: number): WorkbenchGameState {
  if (prev.phase !== "running" || prev.paused) return prev;
  const dt = Math.max(0, Math.min(0.08, rawDtSec));
  const s: WorkbenchGameState = structuredClone(prev);
  s.elapsedSec += dt;
  s.shake = Math.max(0, s.shake - dt * 1.6);

  for (const p of s.particles) {
    p.age += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 120 * dt;
  }
  s.particles = s.particles.filter((p) => p.age < p.ttl);

  for (const pop of s.popups) {
    pop.age += dt;
    pop.y -= 18 * dt;
  }
  s.popups = s.popups.filter((pop) => pop.age < pop.ttl);

  if (s.hitstop > 0) {
    s.hitstop = Math.max(0, s.hitstop - dt);
    return s;
  }

  // ---------- G1: PagedAttention Dynamic KV & Preemption ----------
  if (s.levelId === 1) {
    for (const c of s.g1.cells) c.flash = Math.max(0, c.flash - dt * 1.8);
    for (const sw of s.g1.swapSlots) sw.swapCooldown = Math.max(0, sw.swapCooldown - dt);

    const totalTracked = s.goalDone + s.g1.active.length + s.g1.swapSlots.length + s.g1.queue.length;
    if (totalTracked < s.goalTotal + 2 && s.g1.queue.length < 3) {
      s.g1.spawnTimer -= dt;
      if (s.g1.spawnTimer <= 0) {
        s.g1.queue.push(g1MakeQueuedReq(s.g1.nextSeqId++));
        s.g1.spawnTimer = 3.1;
      }
    }

    // Queue patience decay
    const keptQueue: G1QueuedReq[] = [];
    for (const q of s.g1.queue) {
      q.patience -= dt;
      if (q.patience <= 0) {
        wbHurt(s, 115, 210, `${q.label} 排队超时丢单!`);
        if (s.phase !== "running") return s;
      } else {
        keptQueue.push(q);
      }
    }
    s.g1.queue = keptQueue;

    // Active sequence dynamic decode growth (+1 page per growInterval)
    let anyStarved = false;
    const finishedIds = new Set<number>();
    for (const seq of s.g1.active) {
      seq.growTimer += dt;
      if (seq.growTimer >= seq.growInterval) {
        if (seq.pages >= seq.targetPages) {
          finishedIds.add(seq.id);
        } else if (g1FreeCount(s.g1) > 0) {
          g1AllocPages(s.g1, seq.id, seq.label, seq.color, 1);
          seq.pages += 1;
          seq.growTimer = 0;
          seq.starved = false;
          wbEmit(s, "click");
        } else {
          seq.growTimer = seq.growInterval;
          seq.starved = true;
          anyStarved = true;
        }
      }
    }

    if (finishedIds.size > 0) {
      for (const id of finishedIds) {
        const seq = s.g1.active.find((a) => a.id === id);
        if (!seq) continue;
        const freed = g1ReleaseSeqPages(s.g1, id);
        g1SyncBaseline(s.g1, id, seq.targetPages, true);
        s.goalDone += 1;
        s.wave = s.goalDone >= 7 ? 3 : s.goalDone >= 4 ? 2 : 1;
        wbAward(s, 340, 175, 170, `${seq.label} 完工释 ${freed} 页!`, true);
      }
      s.g1.active = s.g1.active.filter((a) => !finishedIds.has(a.id));
      if (s.g1.selectedSeqId !== null && finishedIds.has(s.g1.selectedSeqId)) {
        s.g1.selectedSeqId = s.g1.active[0]?.id ?? null;
      }
      checkWbVictory(s);
      if (s.phase !== "running") return s;
    }

    if (anyStarved) {
      s.g1.deadlockSec += dt;
      if (s.g1.deadlockSec >= s.g1.deadlockLimit) {
        s.g1.deadlockSec = 0;
        // Force-evict youngest sequence to break deadlock after OOM penalty
        const victim = [...s.g1.active].sort((a, b) => a.pages - b.pages)[0];
        if (victim) {
          g1ReleaseSeqPages(s.g1, victim.id);
          g1SyncBaseline(s.g1, victim.id, victim.targetPages, true);
          s.g1.active = s.g1.active.filter((a) => a.id !== victim.id);
        }
        wbHurt(s, 340, 210, "KV 池死锁 OOM! 必须抢占换出短序列");
      }
    } else {
      s.g1.deadlockSec = Math.max(0, s.g1.deadlockSec - dt * 1.8);
    }
    return s;
  }

  // ---------- G2: Chunked Prefill Budget Throttle ----------
  if (s.levelId === 2) {
    s.g2.gateRemaining = Math.max(0, s.g2.gateRemaining - dt);
    s.g2.gateCooldown = Math.max(0, s.g2.gateCooldown - dt);

    // Wave profile transitions
    if (s.goalDone < 4) {
      s.wave = 1;
      s.g2.waveIndex = 1;
      s.g2.targetDecodes = 4;
      s.g2.waveTitle = "W1 均衡混跑 (4解码) · 512 稳守 50ms";
    } else if (s.goalDone < 8) {
      s.wave = 2;
      s.g2.waveIndex = 2;
      s.g2.targetDecodes = 1;
      s.g2.waveTitle = "W2 4K RAG 洪峰 (1解码) · 升档 1024/2048 提 MFU!";
    } else {
      s.wave = 3;
      s.g2.waveIndex = 3;
      s.g2.targetDecodes = 6;
      s.g2.waveTitle = "W3 6路解码并发潮 · 速降 256/512 + 紧急闸防 TPOT 爆红!";
    }
    const desiredDecodes = s.g2.gateRemaining > 0 ? Math.max(1, s.g2.targetDecodes - 2) : s.g2.targetDecodes;
    s.g2.activeDecodes = desiredDecodes;

    // Sync visible decode skiffs on lower river
    while (s.g2.boats.length < s.g2.activeDecodes) {
      const idx = s.g2.boats.length;
      s.g2.boats.push({
        id: s.g2.nextId++,
        x: 60 + idx * 88,
        y: 288 + (idx % 2) * 32,
        speed: 58 + (idx % 3) * 8,
        jitter: 0,
      });
    }
    if (s.g2.boats.length > s.g2.activeDecodes) {
      s.g2.boats.length = s.g2.activeDecodes;
    }

    // Spawn incoming prefill rafts (paused while Emergency Gate is closed)
    const activeRaftCount = s.g2.rafts.filter((r) => !r.done).length;
    if (s.g2.gateRemaining <= 0 && activeRaftCount < 3 && s.goalDone + activeRaftCount < s.goalTotal + 2) {
      s.g2.spawnTimer -= dt;
      if (s.g2.spawnTimer <= 0) {
        const w = s.g2.waveIndex;
        const tokensTotal = w === 2 ? 4096 : w === 1 ? 3072 : 2048;
        const ttftLimit = w === 2 ? 8.0 : w === 3 ? 11.8 : 11.0;
        const label =
          w === 2
            ? `RAG 4K #${s.g2.raftsSpawned + 1}`
            : `长文 ${tokensTotal / 1024}K #${s.g2.raftsSpawned + 1}`;
        const raft: G2PrefillRaft = {
          id: s.g2.nextId++,
          label,
          tokensTotal,
          tokensDone: 0,
          ttftElapsed: 0,
          ttftLimit,
          x: 76,
          done: false,
        };
        s.g2.rafts.push(raft);
        if (s.g2.priorityRaftId === null) s.g2.priorityRaftId = raft.id;
        s.g2.raftsSpawned += 1;
        s.g2.spawnTimer = w === 2 ? 3.2 : 3.3;
      }
    }

    // Move rafts & check TTFT deadlines
    for (const r of s.g2.rafts) {
      if (r.done) continue;
      r.ttftElapsed += dt;
      const frac = Math.min(1, r.ttftElapsed / r.ttftLimit);
      r.x = 76 + frac * 430;
      if (r.ttftElapsed >= r.ttftLimit) {
        r.done = true;
        wbHurt(s, r.x, 168, `${r.label} TTFT 爆红超时! (预算档位过低)`);
        if (s.phase !== "running") return s;
      }
    }
    s.g2.rafts = s.g2.rafts.filter((r) => !r.done);

    // Move decode boats (jitter violently if stepLatencyMs > 50ms)
    const overRedline = s.g2.stepLatencyMs > s.g2.tpotRedlineMs;
    for (const b of s.g2.boats) {
      b.jitter = overRedline ? Math.min(1, b.jitter + dt * 4) : Math.max(0, b.jitter - dt * 4);
      const spd = overRedline ? b.speed * 0.28 : b.speed;
      b.x += spd * dt;
      if (b.x > 580) b.x = 52;
    }

    // Execute NPU step every stepInterval
    s.g2.stepTimer += dt;
    if (s.g2.stepTimer >= s.g2.stepInterval) {
      s.g2.stepTimer -= s.g2.stepInterval;
      const target = s.g2.rafts.find((r) => r.id === s.g2.priorityRaftId && !r.done) ?? s.g2.rafts[0];
      const effectiveBudget = s.g2.gateRemaining > 0 ? Math.min(256, s.g2.budget) : s.g2.budget;
      const prefillTok = target ? Math.min(target.tokensTotal - target.tokensDone, effectiveBudget) : 0;
      const tel = g2ComputeStepTelemetry(s.g2.budget, s.g2.activeDecodes, prefillTok);
      s.g2.stepLatencyMs = tel.stepLatencyMs;
      s.g2.mfuPct = tel.mfuPct;

      if (tel.stepLatencyMs > s.g2.tpotRedlineMs) {
        const gain = Math.min(42, (tel.stepLatencyMs - 50) * 1.45);
        s.g2.tpotStress = Math.min(100, s.g2.tpotStress + gain);
        wbEmit(s, "warn");
        if (s.g2.tpotStress >= 100) {
          s.g2.tpotStress = 0;
          wbHurt(s, 320, 310, `TPOT 步长 ${tel.stepLatencyMs}ms > 50ms 红线! 速降档!`);
          if (s.phase !== "running") return s;
        }
      } else {
        s.g2.tpotStress = Math.max(0, s.g2.tpotStress - 8);
        if (tel.mfuPct >= 55 && prefillTok > 0) s.g2.highMfuSteps += 1;
      }

      if (target && prefillTok > 0) {
        target.tokensDone += prefillTok;
        if (target.tokensDone >= target.tokensTotal) {
          target.done = true;
          s.g2.rafts = s.g2.rafts.filter((r) => !r.done);
          if (s.g2.priorityRaftId === target.id) {
            s.g2.priorityRaftId = s.g2.rafts[0]?.id ?? null;
          }
          s.goalDone += 1;
          const perfect = tel.stepLatencyMs <= 50 && tel.mfuPct >= 55;
          wbAward(s, target.x, 165, 160, `${target.label} 首字完工`, perfect);
          checkWbVictory(s);
        }
      }
    }
    s.g2.displayLatencyMs += (s.g2.stepLatencyMs - s.g2.displayLatencyMs) * Math.min(1, dt * 8);
    return s;
  }

  // ---------- G3: RadixAttention 4-Slot Pin & Hot/Cold Eviction ----------
  if (s.levelId === 3) {
    s.g3.furnaceHeat = Math.max(0, s.g3.furnaceHeat - dt * 3.8);
    for (const sl of s.g3.slots) sl.flash = Math.max(0, sl.flash - dt * 1.8);
    const cur = s.g3.current;
    if (cur) {
      cur.timer -= dt;
      if (cur.timer <= 0) {
        // Auto-fallback on timeout: Naive LRU Admit (teaches why ignoring noise/hits overheats!)
        if (cur.prefix === "noise") {
          const evicted = g3PolluteLruWithNoise(s.g3);
          s.g3.misses += 1;
          g3ApplyFurnaceHeat(s, 22, 555, 250);
          wbPopup(
            s,
            310,
            290,
            evicted
              ? `超时默认入槽! 闲聊挤掉 ${G3_PREFIX_META[evicted].short}`
              : "超时默认入槽! 闲聊污染缓存",
            "danger",
          );
          wbEmit(s, "jam");
        } else {
          const cached = s.g3.slots.find((sl) => sl.prefix === cur.prefix);
          if (cached) {
            cached.lastUsedStep = s.g3.stepCounter++;
            s.g3.misses += 1;
            g3ApplyFurnaceHeat(s, 18, 555, 250);
            wbPopup(s, 310, 290, `错失直通! ${cur.label} 误入研磨炉`, "danger");
          } else {
            g3InsertIntoCache(s.g3, cur.prefix);
            s.g3.misses += 1;
            g3ApplyFurnaceHeat(s, 18 + cur.promptK * 3, 555, 250);
            wbPopup(s, 310, 290, `超时重算 ${cur.label}`, "gold");
          }
          wbEmit(s, "warn");
        }
        if (s.phase === "running") g3Advance(s);
      }
    }
    return s;
  }

  // ---------- G4: P/D Disaggregation xPyD Ratio & RDMA Backpressure ----------
  if (s.levelId === 4) {
    s.g4.flushCooldown = Math.max(0, s.g4.flushCooldown - dt);
    s.g4.boostSec = Math.max(0, s.g4.boostSec - dt);

    // Spawn requests across 3 distinct regimes (never soft-lock if a job drops)
    const busyCount = s.g4.nodes.filter((n) => n.busyJobId !== null).length;
    const inFlight = s.g4.queue.length + s.g4.rdmaBus.length + busyCount;
    if (s.goalDone + inFlight < s.goalTotal + 1 && s.g4.queue.length < 5) {
      s.g4.spawnTimer -= dt;
      if (s.g4.spawnTimer <= 0) {
        const req = g4MakeReq(s.g4.nextId++, s.g4.spawnedCount);
        s.g4.queue.push(req);
        s.g4.spawnedCount += 1;
        s.g4.spawnTimer = req.regime === "cot" ? 1.85 : 2.0;
      }
    }

    // Update current wave & traffic regime banner
    const activeRegime =
      s.goalDone >= 12 || s.g4.spawnedCount > 12
        ? "mix"
        : s.goalDone >= 5 || s.g4.spawnedCount > 6
          ? "cot"
          : "rag";
    s.g4.regime = activeRegime;
    if (activeRegime === "rag") {
      s.wave = 1;
      s.g4.regimeTitle = "W1 长文档 RAG 潮 · Prefill 吃重 → 3P:1D";
    } else if (activeRegime === "cot") {
      s.wave = 2;
      s.g4.regimeTitle = "W2 深度 CoT 推理潮 · Decode 极长 → 速切 1P:3D!";
    } else {
      s.wave = 3;
      s.g4.regimeTitle = "W3 混合潮汐突发 · 灵活切换 2P:2D + RDMA 清道";
    }

    // Queue patience decay
    const nextQueue: G4QueuedReq[] = [];
    for (const q of s.g4.queue) {
      q.patience -= dt;
      if (q.patience <= 0) {
        wbHurt(s, 115, 210, `${q.label} 上游排队超时!`);
        if (s.phase !== "running") return s;
      } else {
        nextQueue.push(q);
      }
    }
    s.g4.queue = nextQueue;

    // Advance RDMA bus transit
    for (const pkt of s.g4.rdmaBus) {
      if (!pkt.ready) {
        pkt.transit = Math.min(1, pkt.transit + dt * 1.15);
        if (pkt.transit >= 1) pkt.ready = true;
      }
    }

    // Step all 4 NPU Nodes
    for (const node of s.g4.nodes) {
      if (node.drainingSec > 0) {
        node.drainingSec = Math.max(0, node.drainingSec - dt);
        if (node.drainingSec <= 0 && node.pendingRole) {
          node.role = node.pendingRole;
          node.pendingRole = null;
          node.busyJobId = null;
          node.busyLabel = "";
          node.jobElapsed = 0;
          node.stalled = false;
          wbBurst(s, 170 + node.id * 112, 145, node.role === "P" ? "#E29534" : "#15A695", 8);
        }
        continue;
      }

      if (node.role === "P") {
        if (node.busyJobId === null && s.g4.queue.length > 0) {
          const req = s.g4.queue.shift()!;
          node.busyJobId = req.id;
          node.busyLabel = req.label;
          node.jobElapsed = 0;
          node.jobDuration = req.prefillSec;
          node.stalled = false;
          // Stash decodeSec encoded in id map via regime heuristic (keep exact value via helper)
        } else if (node.busyJobId !== null) {
          if (node.jobElapsed < node.jobDuration) {
            node.jobElapsed = Math.min(node.jobDuration, node.jobElapsed + dt);
          }
          if (node.jobElapsed >= node.jobDuration) {
            if (s.g4.rdmaBus.length < s.g4.rdmaCapacity) {
              const decSec = node.busyLabel.includes("CoT")
                ? 3.85
                : node.busyLabel.includes("混合RAG")
                  ? 1.5
                  : 1.05;
              s.g4.rdmaBus.push({
                id: node.busyJobId,
                label: node.busyLabel,
                decodeSec: decSec,
                transit: 0,
                ready: false,
              });
              node.busyJobId = null;
              node.busyLabel = "";
              node.jobElapsed = 0;
              node.stalled = false;
              wbEmit(s, "dispatch");
            } else {
              node.stalled = true;
            }
          }
        }
      } else {
        // D Decode node
        if (node.busyJobId === null) {
          const readyIdx = s.g4.rdmaBus.findIndex((p) => p.ready);
          if (readyIdx >= 0) {
            const pkt = s.g4.rdmaBus.splice(readyIdx, 1)[0]!;
            node.busyJobId = pkt.id;
            node.busyLabel = pkt.label;
            node.jobElapsed = 0;
            node.jobDuration = pkt.decodeSec;
            node.stalled = false;
          }
        } else {
          const speed = s.g4.boostSec > 0 ? 1.7 : 1.0;
          node.jobElapsed += dt * speed;
          if (node.jobElapsed >= node.jobDuration) {
            const doneLabel = node.busyLabel;
            node.busyJobId = null;
            node.busyLabel = "";
            node.jobElapsed = 0;
            s.goalDone += 1;
            wbAward(s, 170 + node.id * 112, 160, 150, `${doneLabel} 完工`, s.g4.rdmaBus.length <= 2);
            checkWbVictory(s);
            if (s.phase !== "running") return s;
          }
        }
      }
    }

    // Backpressure detection: RDMA 4/4 full + at least one P node stalled
    s.g4.backpressureActive = s.g4.rdmaBus.length >= s.g4.rdmaCapacity && s.g4.nodes.some((n) => n.stalled);
    if (s.g4.backpressureActive) {
      s.g4.backpressureSec += dt;
      if (s.g4.backpressureSec >= s.g4.backpressureLimit) {
        s.g4.backpressureSec = 1.0;
        s.g4.rdmaBus.shift();
        wbHurt(s, 320, 260, "RDMA 4/4 背压锁死! D 节点不足拖垮全集群!");
      }
    } else {
      s.g4.backpressureSec = Math.max(0, s.g4.backpressureSec - dt * 1.4);
    }
    return s;
  }

  // ---------- G5: 8-Card HCCL Dual-Ring Probe Forensics ----------
  s.g5.pulseAge += dt;
  s.g5.solvedFlash = Math.max(0, s.g5.solvedFlash - dt);
  s.g5.roundTimeLeft = Math.max(0, s.g5.roundTimeLeft - dt);
  if (s.g5.roundTimeLeft <= 0) {
    s.hearts = 0;
    s.phase = "gameover";
    s.failReason = "GAME OVER · HCCL 看门狗倒计时归零，8 卡环网集体熔断";
    wbEmit(s, "gameover");
  }
  return s;
}
