import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  applyUnifiedToneMapping,
  STAGE_EXPOSURE_TOKENS,
  UNIFIED_STAGE_TONE_MAPPING,
} from "./stageCalibration";

describe("AgX stage calibration", () => {
  it.each([
    ["city", 1.08, 1.12],
    ["hardware", 1.34, 1.23],
    ["hardware-embedded", 0.9, 0.86],
    ["hardware-deploy", 1.06, 0.98],
    ["workbench", 0.98, 0.86],
    ["model-tensor", 1.04, 1.1],
    ["wiki-scene", 1.04, 1.08],
  ] as const)("applies Porcelain and Basalt exposure on %s", (profile, porcelain, basalt) => {
    expect(UNIFIED_STAGE_TONE_MAPPING).toBe(THREE.AgXToneMapping);
    expect(STAGE_EXPOSURE_TOKENS[profile]).toEqual({ porcelain, basalt });
    const renderer = { toneMapping: THREE.NoToneMapping, toneMappingExposure: 0 };
    applyUnifiedToneMapping(renderer, profile, "porcelain");
    expect(renderer.toneMapping).toBe(THREE.AgXToneMapping);
    expect(renderer.toneMappingExposure).toBe(porcelain);
    applyUnifiedToneMapping(renderer, profile, "basalt");
    expect(renderer.toneMappingExposure).toBe(basalt);
  });

  it("respects a wiki exposure override without changing the next theme's default", () => {
    const renderer = { toneMapping: THREE.NoToneMapping, toneMappingExposure: 1 };
    applyUnifiedToneMapping(renderer, "wiki-scene", "porcelain", 0.94);
    expect(renderer.toneMapping).toBe(THREE.AgXToneMapping);
    expect(renderer.toneMappingExposure).toBe(0.94);
    applyUnifiedToneMapping(renderer, "wiki-scene", "basalt");
    expect(renderer.toneMappingExposure).toBe(1.08);
  });
});
