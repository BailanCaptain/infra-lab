import { MathUtils, Vector3 } from "three";
import { disposeGroup } from "./level-builders.js";

// Retain the visible cabinet while its selected shell is replaced by the
// full computer. Both are in decimetres after the conversion below. The
// camera moves from the actual viewing angle to the service view. Do not
// change any component's local transform or the cached GLB hierarchy.
export function beginExtraction(pod, index, computer, initialFov) {
  const cabinet = pod.root;
  const {origin, scale} = pod.unmount(index,computer.userData.bladeType);
  cabinet.scale.divideScalar(scale);
  const home = origin.sub(computer.position);
  const travel = (computer.userData.powerDepth ?? computer.userData.depth) + 1.4;
  const offset = new Vector3();
  function pose(root, t) {
    const follow = MathUtils.smoothstep(t, .02, 1);
    const size = MathUtils.lerp(scale, 1, follow);
    offset.copy(home);
    offset.z += travel * MathUtils.smoothstep(t, 0, .56);
    cabinet.position.copy(offset).negate();
    // Move the rack out of the crop only after the rear has cleared it.
    cabinet.position.x += 36 * MathUtils.smoothstep(t, .56, 1);
    root.scale.setScalar(size);
    root.position.copy(offset).multiplyScalar(size*(1-follow));
    root.add(cabinet);
  }
  function render(root, {renderer, scene, camera}, t) {
    const fov = camera.fov;
    pose(root, t);
    camera.fov = MathUtils.lerp(initialFov, fov, MathUtils.smoothstep(t, 0, 1));
    camera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
    try {
      renderer.render(scene, camera);
    } finally {
      // Between frames, picking, camera fitting and changes of level
      // operate on the original coordinate space.
      root.remove(cabinet);
      root.scale.setScalar(1);
      root.position.set(0,0,0);
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }
  return {pose, render, dispose:()=>disposeGroup(cabinet)};
}
