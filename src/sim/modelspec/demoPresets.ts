/**
 * Zero-dependency lightweight defaults for Wave-4 showcase model presets.
 * Consumed by `src/content/town/handoff.ts` so the Workshop (`/#/journey`) never
 * pulls the full `sim-modelspec` snapshot/evaluator chunk (~817 KiB).
 */

export type Wave4DemoPresetId =
  | "deepseek-v3-mla"
  | "deepseek-v4-1-flash"
  | "glm-5-3-flash"
  | "hybrid-kda-gqa"
  | "csa2-sparse-mla"
  | "engram-conditional";

export type Wave4DemoPrecision = "bf16" | "w8a8_dynamic" | "w4a8";

export interface Wave4DemoPresetDefaults {
  readonly id: Wave4DemoPresetId;
  readonly recommendedTp: number;
  readonly recommendedPp: number;
  readonly recommendedDp: number;
  readonly recommendedEnableEp: boolean;
  readonly recommendedPrecision: Wave4DemoPrecision;
}

export const WAVE4_DEMO_PRESET_DEFAULTS: readonly Wave4DemoPresetDefaults[] = [
  {
    id: "deepseek-v3-mla",
    recommendedTp: 8,
    recommendedPp: 2,
    recommendedDp: 1,
    recommendedEnableEp: true,
    recommendedPrecision: "w8a8_dynamic",
  },
  {
    id: "hybrid-kda-gqa",
    recommendedTp: 2,
    recommendedPp: 1,
    recommendedDp: 1,
    recommendedEnableEp: false,
    recommendedPrecision: "bf16",
  },
  {
    id: "csa2-sparse-mla",
    recommendedTp: 8,
    recommendedPp: 2,
    recommendedDp: 1,
    recommendedEnableEp: true,
    recommendedPrecision: "w8a8_dynamic",
  },
  {
    id: "engram-conditional",
    recommendedTp: 2,
    recommendedPp: 1,
    recommendedDp: 2,
    recommendedEnableEp: false,
    recommendedPrecision: "bf16",
  },
  {
    id: "deepseek-v4-1-flash",
    recommendedTp: 4,
    recommendedPp: 1,
    recommendedDp: 4,
    recommendedEnableEp: true,
    recommendedPrecision: "w4a8",
  },
  {
    id: "glm-5-3-flash",
    recommendedTp: 8,
    recommendedPp: 1,
    recommendedDp: 2,
    recommendedEnableEp: true,
    recommendedPrecision: "w8a8_dynamic",
  },
] as const;
