import * as THREE from "three";
import { describe, expect, it } from "vitest";
// @ts-expect-error untyped ESM controller shared with the hardware viewer
import { createDeployMacroController } from "../../../experiences/hardware/deploy-cluster.js";
// @ts-expect-error untyped ESM helpers shared with the hardware viewer
import { disposeGroup } from "../../../experiences/hardware/level-builders.js";
// @ts-expect-error untyped ESM catalog shared with the hardware viewer
import { MODELS } from "../../../experiences/hardware/model-catalog.js";

const pool = {
  targetModel: "ascend-950dt",
  nodeCount: 2,
  totalRanks: 16,
  ranksPerNode: 8,
  tp: 8,
  pp: 2,
  dp: 1,
  pcp: 1,
  cardGiB: 144,
  u: 0.9,
  weightGiB: 50,
  runtimeGiB: 10,
  kvGiB: 40,
};

function rayTo(origin: THREE.Vector3, target: THREE.Vector3) {
  return new THREE.Raycaster(origin, target.clone().sub(origin).normalize());
}

describe("Atlas 950 deployment picking", () => {
  it("blocks rear and oblique rays while keeping each visible blade selectable", () => {
    const scene = new THREE.Scene();
    const unitBox = new THREE.BoxGeometry();
    const macro = createDeployMacroController({
      scene,
      resources: { unitBox },
      MODELS,
      getLabelsTags: () => null,
      getLabelsLines: () => null,
      disposeGroup,
    });
    try {
      expect(macro.buildCluster(pool, {}, {})).toBe(true);
      scene.updateMatrixWorld(true);
      expect(macro.nodes).toHaveLength(pool.nodeCount);
      const rearRays: THREE.Raycaster[] = [];
      for (const node of macro.nodes) {
        const face: THREE.Vector3 = node.anchorWorld.clone().setX(node.group.position.x);
        // Aim at the blade face outside the HBM bar as well as the bar itself.
        for (const point of [face, face.clone().add(new THREE.Vector3(-2.2, 0, 0))]) {
          const front = rayTo(new THREE.Vector3(point.x, point.y, 30), point);
          expect(macro.raycastMacro(front)?.nodeIdx).toBe(node.nodeIdx);
        }
        const rear = rayTo(new THREE.Vector3(face.x, face.y, -30), face);
        rearRays.push(rear);
        expect(macro.raycastMacro(rear)).toBeNull();
        expect(macro.raycastMacro(rayTo(macro.cameraPose.rearPos, face))).toBeNull();
      }

      // The same rear rays can reach the exposed blades once the rack is removed.
      expect(macro.buildCluster({ ...pool, hideCabinets: true }, {}, {})).toBe(true);
      scene.updateMatrixWorld(true);
      for (const [nodeIdx, rear] of rearRays.entries()) {
        expect(macro.raycastMacro(rear)?.nodeIdx).toBe(nodeIdx);
      }
    } finally {
      macro.dispose();
      unitBox.dispose();
    }
  });
});
