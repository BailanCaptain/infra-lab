import type { Operator } from "../../sim/modelspec/graph";
import type { AttentionSpec } from "../../sim/modelspec/types";

/** Channel 1: Architecture family for layer ruler, 3D stack tower, and depth legend. */
export type ArchitectureFamily = "dense" | "moe" | "mla_gqa" | "linear_hybrid" | "draft";

/** Channel 2: Orthogonal compute role mapped directly to `getMonographPalette(isDark)` (DESIGN.md §1.1). */
export type ComputeRole = "input" | "weight" | "partial" | "output" | "kv" | "comm";

/** Shared by the layer ruler, the 3D stack and its legend. */
export function attentionFamily(a: AttentionSpec) {
  if (a.kind === "linear_kda") return "linear";
  if (a.v4?.ratio === 0 || (a.isKvSource === false && a.kvSourceLayer === undefined)) return "window";
  if (a.isKvSource === false || a.v4?.ratio === 128) return "reuse";
  if (a.msa || a.qsa || a.kind === "dsa") return "sparse";
  return "attention";
}

/** Separates architectural layer family from per-operator compute role. */
export function architectureFamily(
  a: AttentionSpec,
  mlpKind?: "dense" | "moe",
  isDraft = false,
): ArchitectureFamily {
  if (isDraft) return "draft";
  if (a.kind === "linear_kda") return "linear_hybrid";
  if (mlpKind === "moe") return "moe";
  if (a.kind === "mla" || a.kind === "gqa" || a.kind === "mqa" || a.kind === "mha" || a.kind === "dsa") {
    return "mla_gqa";
  }
  return "dense";
}

/** Calibrated Silicon Monograph Porcelain hexes for attention architecture families. */
export const attentionColors = {
  linear: "#0E7C6B",
  attention: "#2952C8",
  window: "#A16207",
  reuse: "#596577",
  sparse: "#0B877D",
} as const;

/** Dual-theme CSS custom property tokens for ruler & legend swatches (Porcelain + Basalt). */
export const attentionColorVars: Record<ReturnType<typeof attentionFamily>, string> = {
  linear: "var(--mx-fam-linear, #0E7C6B)",
  attention: "var(--mx-fam-attention, #2952C8)",
  window: "var(--mx-fam-window, #A16207)",
  reuse: "var(--mx-fam-reuse, #596577)",
  sparse: "var(--mx-fam-sparse, #0B877D)",
};

/**
 * Canonical orthogonal compute role (DESIGN.md §1.1):
 * - Strictly separates KV cache / recurrent state (`kv`) from MoE weights (`weight`)
 * - Strictly separates attention/residual output (`output`) from shared weights (`weight`)
 * - Routes MoE dispatch / router decisions to communication (`comm`)
 */
export function computeRole(op: Operator): ComputeRole {
  switch (op.kind) {
    case "input":
      return "input";
    case "norm":
    case "gate":
      return "partial";
    case "projection":
      if (op.id.endsWith(".self_attn.kv")) return "kv";
      if (op.id.endsWith(".attn.o_proj") || op.id.endsWith(".mlp.down")) return "output";
      return "weight";
    case "memory":
    case "index":
      return "kv";
    case "attention":
      return op.id.endsWith(".linear_attn.state") ? "kv" : "output";
    case "router":
      return "comm";
    case "expert":
    case "mlp":
      return "weight";
    case "combine":
    case "add":
      return "output";
  }
}

/** Legacy group keys preserved for 2D layout consumers with semantic mis-mappings corrected. */
export function operatorGroup(op: Operator) {
  switch (op.kind) {
    case "input":
      return "board";
    case "norm":
      return "idle";
    case "projection":
      if (op.id.endsWith(".self_attn.kv")) return "attention";
      return op.id.includes(".mlp.") ? "expert" : "attention";
    case "attention":
      return op.id.endsWith(".linear_attn.state") ? "linear" : "attention";
    case "gate":
      return "amber";
    case "memory":
      return op.id.endsWith(".self_attn.cache") ? "attention" : "linear";
    case "index":
    case "router":
      return "linear";
    case "expert":
    case "mlp":
      return "expert";
    case "combine":
    case "add":
      return "board";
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
