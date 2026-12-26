import { embedding, maskedAttention } from "../../sim/town/chain";
import { fraction, type Study } from "../../sim/town/demonstration";
import { attentionWeights } from "../../sim/town/examples";
import { cos, sin } from "../../sim/town/world";
import { attachment } from "./relief";

// The ray endpoints are points on the authored facets. Both renderers
// project these same points, including the height of the instrument feet.
export const prism = { y: 0.24, z: 0.579, scale: 1.023 };
export const spectrum = [0xff9173, 0xffc16b, 0xe7ef7c, 0x68eee1, 0x8cdaff, 0xd2a1ff].map((tint, i) => {
  const a = (i - 2.5) * 0.485;
  const edge = attachment("prism", 64 + 25 * Math.sin(a), 80, prism.scale);
  return {
    tint,
    x: 1.149 * Math.sin(a),
    z: -1.115 * Math.cos(a),
    edge: { x: edge.x, y: prism.y + edge.y, z: prism.z + edge.z },
  };
});

export function prismRow(p: number, s?: Study) {
  return s?.branch?.test === "lookup" && s.branch.side ? 2 : Math.min(2, Math.floor(3 * p));
}

export function spectralRod(i: number, p: number, s?: Study) {
  const magnitude = Math.abs(embedding[prismRow(p, s)]![i]!);
  const u = s?.branch?.test === "lookup" && s.branch.side ? p : p * 3 - Math.floor(p * 3);
  return {
    scale: 0.586 + 1.103 * magnitude,
    reach: p === 1 ? 1 : fraction(u * 11 - i),
    width: 0.557 + 0.789 * magnitude,
  };
}

export const mirror = { y: 0.31, z: 0.553, scale: 1.12 };
const dish = attachment("mirror", 58, 83, mirror.scale);
export const focalPoint = {
  x: dish.x,
  y: mirror.y + dish.y + 0.36 * sin,
  z: mirror.z + dish.z + 0.36 * cos,
};
export const keys = Array.from({ length: 4 }, (_, i) => {
  const angle = (i - 1.5) * 0.844;
  return { x: 2.103 * Math.sin(angle), z: 2.036 * Math.cos(angle), angle };
});
export const protractor = { radius: 1.299, height: 1.781, base: 0.293, z: -0.954 };
const query = (p: number) => Math.min(keys.length - 1, Math.floor(p * keys.length));
export function mirrorAngle(p: number, s?: Study) {
  return Math.PI * (s ? 0.211 + query(p) * 0.192 : 0.5 + 0.28 * Math.sin(p * 2 * Math.PI));
}

export function keyWeight(i: number, p: number, s?: Study) {
  return (s ? maskedAttention[query(p)]![i] : attentionWeights[i]) ?? 0;
}
