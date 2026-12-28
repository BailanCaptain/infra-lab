import * as T from "three";
import { describe, expect, it, vi } from "vitest";
import { community } from "../../sim/town/community";
import { sockets } from "../../sim/town/world";
import type { palette } from "./atlas";
import { Camera } from "./camera";
import { crystalMaker } from "./crystal";
import { uniforms } from "./lighting";
import { Kit } from "./scene";

describe("第 5 幕 4×4 沉降晶格池共享前缀双金环 (crystalMaker)", () => {
  it("静息态下双金环位于 k.air (depthWrite=false) 且缩至隐藏，当 pageRefs >= 2 时环绕共享前缀晶格显影", () => {
    const kit = new Kit({ dispose: vi.fn() } as unknown as ReturnType<typeof palette>, uniforms());
    const makeCrystal = crystalMaker(kit);
    for (const v of sockets) {
      makeCrystal(v.x, v.y, v.z, v.gold ? "gold" : "blue", 0.43);
    }
    kit.finish();

    const ringBatch = kit.air.children.find(
      (c): c is T.InstancedMesh => c instanceof T.InstancedMesh && c.geometry === kit.ring,
    )!;
    expect(ringBatch).toBeDefined();
    expect((ringBatch.material as T.Material).depthWrite).toBe(false);

    const camera = new Camera();
    camera.resize(1440, 900);
    const state = community();
    const mat = new T.Matrix4();
    const scaleVec = new T.Vector3();

    try {
      // Static rest scene: all 32 ring instances (2 per 16 sockets) collapsed to ~0.0001
      kit.update({
        state,
        view: camera.view,
        night: false,
        lightweight: false,
        focus: false,
        reduced: false,
        hovered: null,
      });
      ringBatch.getMatrixAt(20, mat); // socket #10 (blockAt[10] === P#1) inner ring
      scaleVec.setFromMatrixScale(mat);
      expect(scaleVec.x).toBeLessThan(0.01);

      // Active Act 5 Beat 3 (phase=3, progress=0.6 -> blockAt[10]=P#1 & blockAt[7]=P#4 have pageRefs === 2)
      state.time = 2.0;
      kit.update({
        state,
        study: { act: 5, chapter: 18, phase: 3, progress: 0.6 },
        view: camera.view,
        night: false,
        lightweight: false,
        focus: false,
        reduced: false,
        hovered: null,
      });
      ringBatch.getMatrixAt(20, mat); // socket #10 -> P#1
      scaleVec.setFromMatrixScale(mat);
      expect(scaleVec.x).toBeGreaterThan(0.55);

      ringBatch.getMatrixAt(14, mat); // socket #7 -> P#4
      scaleVec.setFromMatrixScale(mat);
      expect(scaleVec.x).toBeGreaterThan(0.55);

      ringBatch.getMatrixAt(2, mat); // socket #1 -> P#10 (ref=1, unshared) stays collapsed
      scaleVec.setFromMatrixScale(mat);
      expect(scaleVec.x).toBeLessThan(0.01);
    } finally {
      kit.dispose();
    }
  });
});
