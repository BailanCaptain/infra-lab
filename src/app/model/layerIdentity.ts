import type { Operator } from "../../sim/modelspec/graph";
import type { AttentionSpec } from "../../sim/modelspec/types";

/** Shared by the layer ruler, the 3D stack and its legend. */
export function attentionFamily(a: AttentionSpec) {
  if (a.kind === "linear_kda") return "linear";
  if (a.v4?.ratio === 0 || (a.isKvSource === false && a.kvSourceLayer === undefined)) return "window";
  if (a.isKvSource === false || a.v4?.ratio === 128) return "reuse";
  if (a.msa || a.qsa || a.kind === "dsa") return "sparse";
  return "attention";
}
export const attentionColors = {
  linear: "#8d7b94",
  attention: "#6f88ae",
  window: "#b89a6d",
  reuse: "#7c97ad",
  sparse: "#699c8e",
};

/** Shared identities for tensor materials, 2D nodes and the timeline. */
export function operatorGroup(op: Operator) {
  switch (op.kind) {
    case "input":
      return "board";
    case "norm":
      return "idle";
    case "projection":
      if (op.id.endsWith(".self_attn.kv")) return "linear";
      return op.id.includes(".mlp.") ? "expert" : "attention";
    case "attention":
      return op.id.endsWith(".linear_attn.state") ? "expert" : "shared";
    case "gate":
      return "amber";
    case "memory":
      return op.id.endsWith(".self_attn.cache") ? "expert" : "linear";
    case "index":
    case "router":
      return "linear";
    case "expert":
    case "mlp":
      return "expert";
    case "combine":
    case "add":
      return "shared";
  }
}
export function opNumber(step: number) {
  return String(step + 1).padStart(2, "0");
}
export function routerSlots(op: Operator) {
  const k = op.shape?.dims.at(-1);
  return op.kind === "router" && typeof k === "number" && k > 0 ? Math.trunc(k) : 0;
}

export interface SlotGrouping {
  semanticCount: number;
  visualGroups: number;
  groupSpan: number;
  fullGroups: number;
  remainder: number;
  groupCounts: number[];
  aggregated: boolean;
  groupLabel: string | null;
}

function partitionSlots(semanticCount: number, exactCap: number, minGrouped: number): SlotGrouping {
  const k = Math.max(0, Math.trunc(semanticCount));
  if (k <= 0) {
    return {
      semanticCount: 0,
      visualGroups: 0,
      groupSpan: 0,
      fullGroups: 0,
      remainder: 0,
      groupCounts: [],
      aggregated: false,
      groupLabel: null,
    };
  }
  if (k <= exactCap) {
    return {
      semanticCount: k,
      visualGroups: k,
      groupSpan: 1,
      fullGroups: k,
      remainder: 0,
      groupCounts: Array.from({ length: k }, () => 1),
      aggregated: false,
      groupLabel: null,
    };
  }
  let groups = 0;
  for (let d = exactCap; d >= minGrouped; d--) {
    if (k % d === 0) {
      groups = d;
      break;
    }
  }
  if (groups > 0) {
    const span = k / groups;
    return {
      semanticCount: k,
      visualGroups: groups,
      groupSpan: span,
      fullGroups: groups,
      remainder: 0,
      groupCounts: Array.from({ length: groups }, () => span),
      aggregated: true,
      groupLabel: `${groups} 组 × ${span}`,
    };
  }
  const span = Math.max(2, Math.ceil(k / exactCap));
  const fullGroups = Math.floor(k / span);
  const remainder = k % span;
  const counts = Array.from({ length: fullGroups }, () => span);
  if (remainder > 0) counts.push(remainder);
  return {
    semanticCount: k,
    visualGroups: counts.length,
    groupSpan: span,
    fullGroups,
    remainder,
    groupCounts: counts,
    aggregated: true,
    groupLabel: remainder > 0 ? `${fullGroups} 组 × ${span} + ${remainder}` : `${fullGroups} 组 × ${span}`,
  };
}

/**
 * Maps semantic MoE Top-K count to 3D visual slots without silent clamping:
 * - 1..16: exact 1:1 slots
 * - >16: exact divisor in [8..16] (e.g. 48 -> 16 组 × 3, 64 -> 16 组 × 4),
 *   or exact-sum non-uniform groups (e.g. 17 -> 8 组 × 2 + 1) whose counts sum strictly to K.
 */
export function routeSlotGrouping(semanticCount: number): SlotGrouping {
  return partitionSlots(semanticCount, 16, 8);
}

/**
 * Maps single-layer ShortConv kernel taps to 3D visual tap prisms without silent clamping:
 * - 1..exactCap (default 12): exact 1:1 stepped prisms
 * - >exactCap: exact-sum grouped prisms with truthful non-uniform disclosure.
 */
export function convTapGrouping(taps: number, exactCap = 12): SlotGrouping {
  return partitionSlots(taps, exactCap, Math.max(4, Math.floor(exactCap / 2)));
}

/**
 * Maps whole-model overview ShortConv kernel taps to 3D overview cells without silent clamping:
 * - 1..exactCap (default 16): exact 1:1 cells
 * - >exactCap: exact-sum grouped cells with truthful non-uniform disclosure.
 */
export function overviewConvGrouping(taps: number, exactCap = 16): SlotGrouping {
  return partitionSlots(taps, exactCap, Math.max(6, Math.floor(exactCap / 2)));
}
