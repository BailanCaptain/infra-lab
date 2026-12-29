import * as THREE from "three";
import type { ThemeMode } from "../../design/theme";

export const UNIFIED_STAGE_TONE_MAPPING = THREE.AgXToneMapping;

// AgX exposure multipliers, independent of the stage's lighting and PMREM intensity.
// The hardware rigs have stronger reflections on Basalt, while the city and tensor
// stages need a small lift under their darker night lights.
export const STAGE_EXPOSURE_TOKENS = {
  city: { porcelain: 1.08, basalt: 1.12 },
  hardware: { porcelain: 1.34, basalt: 1.23 },
  "hardware-embedded": { porcelain: 0.9, basalt: 0.86 },
  "hardware-deploy": { porcelain: 1.06, basalt: 0.98 },
  workbench: { porcelain: 0.98, basalt: 0.86 },
  "model-tensor": { porcelain: 1.04, basalt: 1.1 },
  "wiki-scene": { porcelain: 1.04, basalt: 1.08 },
} as const satisfies Record<string, Record<ThemeMode, number>>;

export type StageProfile = keyof typeof STAGE_EXPOSURE_TOKENS;

export function applyUnifiedToneMapping(
  renderer: Pick<THREE.WebGLRenderer, "toneMapping" | "toneMappingExposure">,
  profile: StageProfile,
  theme: ThemeMode,
  exposureOverride?: number,
): void {
  renderer.toneMapping = UNIFIED_STAGE_TONE_MAPPING;
  renderer.toneMappingExposure = exposureOverride ?? STAGE_EXPOSURE_TOKENS[profile][theme];
}
