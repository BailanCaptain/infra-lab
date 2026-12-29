import type { ActId } from "./districts";
import type { ArtisanPose, StageTone } from "./stagecraft";

export type RpgEmoteKind =
  | "bulb"
  | "bolt"
  | "gear"
  | "music"
  | "probe"
  | "scale"
  | "game"
  | "ferry"
  | "alert"
  | "book";

export type RpgSpriteId =
  | "carver"
  | "optician"
  | "sampler"
  | "timekeeper"
  | "forgesmith"
  | "ferryman"
  | "harbormaster"
  | "watchkeeper"
  | "lockkeeper"
  | "operator"
  | "researcher"
  | "patcher"
  | "scholar_notes"
  | "scholar_down_idle"
  | "cat"
  | "gramophone";

export interface RpgPropPatch {
  readonly act?: ActId;
  readonly valveIndex?: number;
  readonly activePin?: number;
  readonly loomRow?: number;
  readonly crystalsLit?: readonly number[];
  readonly highlightRank?: number;
  readonly purrHearts?: number;
}

export interface TileSlotOption {
  readonly id: string;
  readonly label: string;
  readonly monoTag: string;
  readonly correct: boolean;
  readonly readoutMono: string;
  readonly feedback: string;
}

export interface ValveTuneStop {
  readonly id: string;
  readonly label: string;
  readonly valueMono: string;
  readonly readoutMono: string;
  readonly insight: string;
  readonly tone: StageTone;
  readonly sweetSpot?: boolean;
}

export interface PinRoutingPort {
  readonly id: string;
  readonly label: string;
  readonly routeMono: string;
  readonly readoutMono: string;
  readonly feedback: string;
  readonly target?: boolean;
  readonly loomRow?: number;
  readonly crystalsLit?: readonly number[];
}

export interface BeatForensicSuspect {
  readonly id: string;
  readonly label: string;
  readonly logMono: string;
  readonly readoutMono: string;
  readonly verdict: string;
  readonly isRootCause: boolean;
  readonly highlightRank?: number;
}

export interface CozyCompanionAction {
  readonly id: string;
  readonly label: string;
  readonly reactionLine: string;
  readonly readoutMono: string;
}

export type RpgMechanicSpec =
  | {
      readonly kind: "tile-slot";
      readonly trayLabel: string;
      readonly options: readonly TileSlotOption[];
    }
  | {
      readonly kind: "valve-tune";
      readonly knobLabel: string;
      readonly initialStop: number;
      readonly stops: readonly ValveTuneStop[];
    }
  | {
      readonly kind: "pin-routing";
      readonly boardLabel: string;
      readonly pins: readonly PinRoutingPort[];
    }
  | {
      readonly kind: "beat-forensic";
      readonly promptMono: string;
      readonly suspects: readonly BeatForensicSuspect[];
    }
  | {
      readonly kind: "cozy-companion";
      readonly companionName: string;
      readonly actions: readonly CozyCompanionAction[];
    };

export interface RpgSessionState {
  readonly stationId: string;
  readonly selectedIndex: number;
  readonly visitedIndices: readonly number[];
  readonly interactionCount: number;
  readonly solved: boolean;
}

export type RpgInput =
  | { readonly type: "select"; readonly index: number }
  | { readonly type: "step"; readonly delta: -1 | 1 }
  | { readonly type: "confirm" }
  | { readonly type: "reset" };

export interface RpgEvalResult {
  readonly state: RpgSessionState;
  readonly solved: boolean;
  readonly optionCount: number;
  readonly activeLabel: string;
  readonly readoutMono: string;
  readonly feedbackText: string;
  readonly tone: StageTone;
  readonly npcPose: ArtisanPose;
  readonly propPatch: RpgPropPatch;
}

export function formatMathMinus(value: string): string {
  return value.replace(/(^|[=\s[(,/:·×+])-(?=\d|∞)/g, "$1−");
}

export function mechanicOptionCount(spec: RpgMechanicSpec): number {
  switch (spec.kind) {
    case "tile-slot":
      return spec.options.length;
    case "valve-tune":
      return spec.stops.length;
    case "pin-routing":
      return spec.pins.length;
    case "beat-forensic":
      return spec.suspects.length;
    case "cozy-companion":
      return spec.actions.length;
  }
}

function clampOptionIndex(spec: RpgMechanicSpec, index: number): number {
  const count = Math.max(1, mechanicOptionCount(spec));
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(count - 1, Math.trunc(index)));
}

export function createRpgSession(stationId: string, spec: RpgMechanicSpec): RpgSessionState {
  const initialIndex = spec.kind === "valve-tune" ? clampOptionIndex(spec, spec.initialStop) : 0;
  return {
    stationId,
    selectedIndex: initialIndex,
    visitedIndices: spec.kind === "valve-tune" ? [initialIndex] : [],
    interactionCount: 0,
    solved: false,
  };
}

function computeSolved(
  spec: RpgMechanicSpec,
  index: number,
  visited: readonly number[],
  count: number,
): boolean {
  if (count <= 0) return false;
  switch (spec.kind) {
    case "tile-slot":
      return Boolean(spec.options[index]?.correct);
    case "valve-tune": {
      const stop = spec.stops[index];
      const hasSweetSpot = spec.stops.some((s) => s.sweetSpot);
      return hasSweetSpot ? Boolean(stop?.sweetSpot) : visited.length >= Math.min(2, spec.stops.length);
    }
    case "pin-routing": {
      const pin = spec.pins[index];
      const hasTarget = spec.pins.some((p) => p.target);
      return hasTarget ? Boolean(pin?.target) : visited.length >= Math.min(2, spec.pins.length);
    }
    case "beat-forensic":
      return Boolean(spec.suspects[index]?.isRootCause);
    case "cozy-companion":
      return true;
  }
}

export function evaluateRpgSession(spec: RpgMechanicSpec, state: RpgSessionState): RpgEvalResult {
  const optionCount = mechanicOptionCount(spec);
  const idx = clampOptionIndex(spec, state.selectedIndex);
  const interacted = state.interactionCount > 0;

  switch (spec.kind) {
    case "tile-slot": {
      const opt = spec.options[idx]!;
      const solved = state.solved || (interacted && opt.correct);
      const tone: StageTone = !interacted ? "neutral" : opt.correct ? "success" : "danger";
      const npcPose: ArtisanPose = !interacted ? "idle" : opt.correct ? "celebrate" : "alarm";
      return {
        state,
        solved,
        optionCount,
        activeLabel: opt.label,
        readoutMono: formatMathMinus(opt.readoutMono),
        feedbackText: interacted ? opt.feedback : `请选择一块木牌嵌入「${spec.trayLabel}」测试机制。`,
        tone,
        npcPose,
        propPatch: { activePin: idx },
      };
    }
    case "valve-tune": {
      const stop = spec.stops[idx]!;
      const npcPose: ArtisanPose = state.solved
        ? "celebrate"
        : interacted
          ? stop.tone === "danger"
            ? "alarm"
            : "action"
          : "idle";
      return {
        state,
        solved: state.solved,
        optionCount,
        activeLabel: `${stop.label} (${formatMathMinus(stop.valueMono)})`,
        readoutMono: formatMathMinus(stop.readoutMono),
        feedbackText: stop.insight,
        tone: stop.tone,
        npcPose,
        propPatch: { valveIndex: idx },
      };
    }
    case "pin-routing": {
      const pin = spec.pins[idx]!;
      const isHit = Boolean(pin.target);
      const hasTarget = spec.pins.some((p) => p.target);
      const tone: StageTone = !interacted ? "kv" : isHit ? "success" : hasTarget ? "danger" : "action";
      const npcPose: ArtisanPose = !interacted
        ? "idle"
        : isHit
          ? "celebrate"
          : hasTarget
            ? "alarm"
            : "action";
      return {
        state,
        solved: state.solved,
        optionCount,
        activeLabel: `${pin.label} · ${formatMathMinus(pin.routeMono)}`,
        readoutMono: formatMathMinus(pin.readoutMono),
        feedbackText: pin.feedback,
        tone,
        npcPose,
        propPatch: {
          activePin: idx,
          ...(pin.loomRow !== undefined ? { loomRow: pin.loomRow } : {}),
          ...(pin.crystalsLit ? { crystalsLit: pin.crystalsLit } : {}),
        },
      };
    }
    case "beat-forensic": {
      const sus = spec.suspects[idx]!;
      const tone: StageTone = !interacted ? "neutral" : sus.isRootCause ? "success" : "danger";
      const npcPose: ArtisanPose = !interacted ? "idle" : sus.isRootCause ? "celebrate" : "alarm";
      return {
        state,
        solved: state.solved,
        optionCount,
        activeLabel: sus.label,
        readoutMono: formatMathMinus(interacted ? sus.readoutMono : spec.promptMono),
        feedbackText: interacted ? sus.verdict : "按 1–3 或点击线索，定界最后正常点与真实瓶颈。",
        tone,
        npcPose,
        propPatch: {
          activePin: idx,
          ...(sus.highlightRank !== undefined ? { highlightRank: sus.highlightRank } : {}),
        },
      };
    }
    case "cozy-companion": {
      const act = spec.actions[idx]!;
      return {
        state,
        solved: state.solved,
        optionCount,
        activeLabel: act.label,
        readoutMono: formatMathMinus(act.readoutMono),
        feedbackText: interacted
          ? act.reactionLine
          : `${spec.companionName}正安静晒着暖阳，按 E 或点击互动。`,
        tone: state.solved ? "token" : "neutral",
        npcPose: interacted ? "celebrate" : "idle",
        propPatch: { purrHearts: state.interactionCount },
      };
    }
  }
}

export function stepRpgStation(
  spec: RpgMechanicSpec,
  state: RpgSessionState,
  input: RpgInput,
): RpgEvalResult {
  if (input.type === "reset") {
    const fresh = createRpgSession(state.stationId, spec);
    return evaluateRpgSession(spec, fresh);
  }

  const count = Math.max(1, mechanicOptionCount(spec));
  let nextIdx = state.selectedIndex;
  if (input.type === "select") {
    nextIdx = clampOptionIndex(spec, input.index);
  } else if (input.type === "step") {
    nextIdx = (state.selectedIndex + input.delta + count) % count;
  } else if (input.type === "confirm") {
    nextIdx =
      state.interactionCount === 0
        ? clampOptionIndex(spec, state.selectedIndex)
        : (state.selectedIndex + 1) % count;
  }

  const visited = state.visitedIndices.includes(nextIdx)
    ? state.visitedIndices
    : [...state.visitedIndices, nextIdx];
  const nextCount = state.interactionCount + 1;
  const solved = state.solved || computeSolved(spec, nextIdx, visited, nextCount);

  const nextState: RpgSessionState = {
    stationId: state.stationId,
    selectedIndex: nextIdx,
    visitedIndices: visited,
    interactionCount: nextCount,
    solved,
  };
  return evaluateRpgSession(spec, nextState);
}
