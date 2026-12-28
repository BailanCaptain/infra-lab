import { workPost } from "../../sim/town/community";
import { cos, east, height, sin, south } from "../../sim/town/world";
import { companions, palms } from "./texels";

// Logical texels on the runtime sheet. The palm centres register the brass knobs
// and the rod pivots, so their motion is independent of the camera zoom.
export const { rect: operatorFrame, height: operatorHeight } = companions.frames.operator;
const x = east(workPost),
  z = south(workPost);
export const controls = palms.map(([u, v], i) => {
  const handX = (u - operatorFrame[0]) / operatorFrame[2] - 0.5;
  const handY = 1 - (v - operatorFrame[1]) / operatorFrame[3];
  const rise = handY * operatorHeight;
  const grip = x + handX * companions.frames.operator.width;
  // Recess the knob along the camera axis. Its centre stays directly behind
  // the fingers in projection, without an arbitrary horizontal correction.
  const recess = 0.047;
  const px = -3.46 + 0.201 * i,
    py = 0.654,
    pz = z - rise * sin - recess * cos;
  const dx = grip - px,
    dy = height(x, z) + rise * cos - py - recess * sin;
  const length = Math.hypot(dx, dy),
    angle = -Math.atan2(dx, dy);
  function stroke(t: number) {
    return 0.126 * Math.sin(0.93 * t + i * 0.45) * Math.sin(0.38 * t);
  }
  return {
    x: px,
    y: py,
    z: pz,
    handX,
    handY,
    length,
    angle,
    stroke,
    displacement(t: number, overrideDelta?: number) {
      const a = overrideDelta ?? stroke(t);
      return { x: dx * (Math.cos(a) - 1) - dy * Math.sin(a), y: dy * (Math.cos(a) - 1) + dx * Math.sin(a) };
    },
  };
});
