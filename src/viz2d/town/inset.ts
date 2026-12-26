import { actOf } from "../../sim/town/equipment";
import { UNIT } from "../../sim/town/world";
import type { Frame } from "./canvas2d";
import { instrument } from "./probe";

export const insetWidth = 288,
  insetHeight = 162,
  insetTop = 84,
  insetRight = 20;
export function downstream(frame: Frame) {
  const dest = frame.study?.downstream;
  if (!dest || frame.view.w < insetWidth + insetRight || frame.view.h < insetHeight + insetTop) return null;
  const center = instrument(dest);
  const z = insetWidth / ((dest === 18 ? 9.55 : dest === 35 ? 8.76 : 8.91) * UNIT);
  const sub: Frame = {
    ...frame,
    study: { ...frame.study!, act: actOf(dest), chapter: dest },
    view: {
      x: center.x - insetWidth / (2 * z),
      y: center.y - insetHeight / (2 * z),
      z,
      w: insetWidth,
      h: insetHeight,
    },
    hovered: null,
    focus: false,
    lightweight: true,
  };
  return sub;
}
