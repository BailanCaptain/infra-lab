import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  applyMonographRigTheme,
  computeMonographPixelRatio,
  MONOGRAPH_BG_HEX,
  resolveMonographLighting,
} from "./createMonographStage";

describe("createMonographStage", () => {
  it("resolves distinct Porcelain and Basalt lighting profiles", () => {
    const hwDay = resolveMonographLighting("hardware", "porcelain");
    const hwNight = resolveMonographLighting("hardware", "basalt");
    expect(hwDay.exposure).toBe(1.12);
    expect(hwNight.envIntensity).toBeGreaterThan(hwDay.envIntensity);

    const embDay = resolveMonographLighting("hardware-embedded", "porcelain");
    expect(embDay.exposure).toBe(0.85);

    const wbDay = resolveMonographLighting("workbench", "porcelain");
    const wbNight = resolveMonographLighting("workbench", "basalt");
    expect(wbDay.exposure).toBe(0.92);
    expect(wbNight.exposure).toBe(0.8);
    expect(wbNight.envIntensity).toBe(0.68);
  });

  it("steps DPR down cleanly by gpuFuse tier while honoring bounds", () => {
    expect(computeMonographPixelRatio("L0", { devicePixelRatio: 3, maxDpr: 2 })).toBe(2);
    expect(computeMonographPixelRatio("L0", { devicePixelRatio: 1, minDpr: 1.35, maxDpr: 2 })).toBe(1.35);
    expect(computeMonographPixelRatio("L1", { devicePixelRatio: 2, maxDpr: 2 })).toBe(1.5);
    expect(computeMonographPixelRatio("L2", { devicePixelRatio: 2, minDpr: 1.35, maxDpr: 2 })).toBe(1);
    expect(computeMonographPixelRatio("L3", { devicePixelRatio: 2, maxDpr: 2 })).toBe(1);
  });

  it("updates scene background, fog, exposure, and lights on theme switch", () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(MONOGRAPH_BG_HEX.porcelain);
    scene.fog = new THREE.Fog(MONOGRAPH_BG_HEX.porcelain, 46, 120);
    const lights = {
      hemisphere: new THREE.HemisphereLight(),
      key: new THREE.DirectionalLight(),
      fill: new THREE.DirectionalLight(),
      rim: new THREE.DirectionalLight(),
    };
    const fakeRenderer = {
      toneMapping: THREE.NoToneMapping,
      toneMappingExposure: 1,
    } as unknown as THREE.WebGLRenderer;

    applyMonographRigTheme(scene, fakeRenderer, lights, "hardware", "basalt", false);
    expect(`#${(scene.background as THREE.Color).getHexString().toUpperCase()}`).toBe(
      MONOGRAPH_BG_HEX.basalt,
    );
    expect(`#${(scene.fog as THREE.Fog).color.getHexString().toUpperCase()}`).toBe(MONOGRAPH_BG_HEX.basalt);
    expect(scene.environmentIntensity).toBe(0.54);
    expect(fakeRenderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);

    // Alpha embedded mode preserves null background
    const embeddedScene = new THREE.Scene();
    embeddedScene.background = null;
    applyMonographRigTheme(embeddedScene, fakeRenderer, lights, "hardware-embedded", "porcelain", true);
    expect(embeddedScene.background).toBeNull();
    expect(fakeRenderer.toneMappingExposure).toBe(0.85);
  });
});
