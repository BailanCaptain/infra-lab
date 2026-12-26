import { fraction, type Study } from "../../sim/town/demonstration";
import { cell, type Joinery, rise } from "./mapJoinery";
import { dieHeight, manifestHeight, pressStroke, sheetRatio } from "./mechanisms";

const signs = [-1, 1] as const;
const dyes = ["#73ece2", "#ffcf74", "#ff9971"] as const;
const iron = "#30474c";

export function mapFoundry(
  j: Joinery,
  strikePress: (strike: number) => void,
  wheel: (x: number, z: number, r: number, p: number) => void,
) {
  const { boss, beam, drum, face, foot, plate, wood, brass, rock } = j;
  function manifest(p: number, s?: Study) {
    plate(0, -1.31 * rise - 0.819, 2.668, 0.241, wood, 0.173);
    plate(0, 0.766, 2.662, 0.218, brass);
    for (let i = 0; i < 3; i++) {
      const x = (i - 1) * 0.813,
        tint = dyes[i]!;
      plate(x, -0.745 - rise * 0.78, 0.132, 1.46 * rise);
      plate(x, -0.26 * rise, 0.786, 1.334);
      for (let k = 0; k < 4; k++)
        boss(x + (k - 1.5) * 0.128, -1.31 * rise - 0.741, 0.059, k < 4 >> i ? tint : iron);
      const h = manifestHeight(p, s, i) * 0.431 * rise;
      // Draw the far stack before the near one, with a visible rim between slabs.
      for (const side of signs)
        for (let k = 1; k <= 2; k++) {
          const y = side * 0.249 - 0.253 * rise - h * k;
          plate(x, y, 0.462, 0.426, brass, h);
          face(x, y, 0.344, 0.303, tint);
          face(x, y + 0.111, 0.344, 0.077, "#56381a55");
          face(x - 0.069, y - 0.111, 0.152, cell, "#fff9d7");
        }
      const length = ((0.896 + 0.104 * fraction(3 * p - i)) * 0.521) / (1 << i);
      face(x, 0.765, 0.544, 0.117, iron);
      face(x + (length - 0.521) * 0.5, 0.765, length, 0.078, tint);
    }
  }

  function rollers(p: number) {
    const ratio = sheetRatio(p);
    const t = p * 3 - Math.floor(p * 3);
    for (const side of signs) {
      plate(side * 0.756, -0.217 - 0.641 * rise, 0.233, 1.584 * rise + 0.281);
      plate(side * 0.756, -0.217 - 1.479 * rise, 0.289, 0.297, brass);
      boss(side * 0.756, -0.217 - 1.479 * rise, 0.068);
    }
    plate(0, 0.519 - 0.591 * rise, 1.228, 0.794, brass, 0.217);
    for (const side of signs) {
      // The plate feeds over the lower roller, behind the upper one.
      if (side > 0) {
        const y = 0.21 + t * 0.243 - rise * (0.647 + 0.138 * ratio);
        plate(0, y, 1.098, 1.011, j.copper, 0.136 * ratio * rise);
        face(0, y, 1.098, 1.011, "#ffcca349");
        face(0, y - 0.23, 1.098, 0.232, "#5226134c");
        for (const end of signs) face(end * 0.481, y, cell, 0.975, "#ffdb9f");
      }
      const y = -0.216 - (0.847 + side * 0.331) * rise;
      plate(0, y, 1.447, 0.517, brass, 0.144);
      face(0, y + 0.197, 1.434, 0.125, "#78382285");
      face(0, y - 0.082, 1.434, 0.093, "#fff8d899");
      for (let i = 0; i < 9; i++) {
        const a = (i / 9 + p * side) * Math.PI * 2;
        if (Math.cos(a) > 0) face(0, y + Math.sin(a) * 0.234, 1.221, cell, "#86562b");
      }
      for (const end of signs) plate(end * 0.723, y, 0.085, 0.511, brass);
    }
    wheel(0.994, 0.319 - rise * 0.57, 0.345, p * 3);
    plate(0, 0.983, 1.832, 0.24, wood);
    face(0, 0.983, 1.726, 0.141, iron);
    face(0.863 * (ratio - 1), 0.983, 1.726 * ratio, 0.077, dyes[1]);
    for (let i = -2; i <= 2; i++) face(i * 0.431, 1.032, cell, 0.082, brass);
  }

  function shafts(p: number) {
    for (const side of signs) {
      const x = side * 0.609;
      drum(x, -0.14 - 0.426 * rise, 0.496, 0.426 * rise, brass);
      wheel(x, -0.049 - 0.834 * rise, 0.413, p * side);
      beam(x, -0.049 - 0.834 * rise, x, 0.271, 0.083, brass);
      boss(x, 0.285, 0.109);
    }
    plate(0, 0.653, 2.413, 0.332, iron);
    for (let i = 0; i < 9; i++) {
      const x = (i - 4) * 0.255,
        on = i === Math.min(8, Math.floor(p * 9));
      const color = dyes[i < 4 ? 0 : i < 6 ? 1 : 2];
      plate(x, 0.641, 0.214, 0.227, brass, 0.056);
      const r = on ? 0.167 : 0.074;
      face(x, 0.64, r, r, color);
      if (on) j.glow(x, 0.64, 0.205, color);
    }
  }
  function stamp(p: number, s?: Study) {
    plate(-0.703, -0.022, 1.762, 1.403, brass);
    const x = 0.851,
      strike = pressStroke(p, s);
    strikePress(strike);
    const bed = 0.028 - 0.445 * rise,
      y = 0.172 - (dieHeight(strike) + 0.176) * rise;
    plate(x, bed, 1.359, 1.317, rock, 0.385 * rise);
    plate(x, bed, 1.179, 1.203, brass, 0.089);
    for (const sign of signs) plate(x + sign * 0.582, -0.469 - 0.803 * rise, 0.133, 1.254 * rise);
    const hot = Math.min(1, strike ** 0.301);
    if (hot > 0) face(x, 0.172 - 0.481 * rise, 1.029 * hot, 1.056 * hot, "#ff9e5e");
    foot(x + 0.063, bed + 0.046, 0.49, 0.516);
    plate(x, y, 0.923, 0.943, "#aa6847", 0.23);
    for (let i = 0; i < 16; i++) boss(x + ((i % 4) - 1.5) * 0.211, y + ((i >> 2) - 1.5) * 0.211, 0.055);
    const head = 0.13 - 1.594 * rise;
    beam(x, head, x, y, 0.158, brass);
    drum(x, y, 0.127, 0.067);
    plate(x, head, 1.375, 0.197, wood, 0.105);
    for (const sign of signs) boss(x + sign * 0.571, head, 0.078);
    drum(x, head - 0.073, 0.207, 0.115);
  }
  return { manifest, rollers, shafts, stamp };
}
