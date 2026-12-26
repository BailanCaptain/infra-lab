import { fraction, type Study } from "../../sim/town/demonstration";
import { microbatchAt, relayAt, relayCount } from "../../sim/town/equipment";
import { cell, type Joinery, type Point, rise } from "./mapJoinery";

const tau = Math.PI * 2;
const cycle = (p: number) => p - Math.floor(p);
const colors = ["#72ece8", "#ffca74", "#fa907e", "#91cdf8"];
const pair = [-1, 1] as const;

export function mapRelay(j: Joinery, wheel: (x: number, z: number, r: number, p: number) => void) {
  const { foot, plate, drum, boss, beam, face, brass, wood, jewel, rock } = j;
  function race(p: number, s?: Study) {
    // Leave the actual riverbed exposed between the two banks. The four
    // paddle wheels run outside the circular route of the cargo.
    for (let i = 0; i < 48; i++) {
      if (i % 12 < 2 || i % 12 > 10) continue;
      const a = (i * tau) / 48,
        u = Math.sin(a),
        v = Math.cos(a);
      const x = u * 2.807,
        z = v * 2.807;
      beam(x - 0.183 * v, z + 0.183 * u, x + 0.183 * v, z - 0.183 * u, 0.3, "#625747");
      beam(x - 0.173 * v, z + 0.173 * u - 0.07, x + 0.173 * v, z - 0.173 * u - 0.07, 0.268, rock);
      beam(
        1.426 * u - 0.096 * v,
        1.426 * v + 0.096 * u,
        1.426 * u + 0.096 * v,
        1.426 * v - 0.096 * u,
        0.127,
        wood,
      );
      if (!(i % 3)) boss(x, z - 0.19, 0.092);
    }
    const count = relayCount(s),
      step = relayAt(s, p);
    drum(0, -0.16, 0.613, 0.188, rock);
    foot(0, -0.195, 0.569, 0.569, brass);
    foot(0, -0.215, 0.511, 0.511, "#34485b");
    for (let i = 0; i < count; i++) {
      const a = ((i - step) * tau) / count;
      jewel(Math.sin(a), Math.cos(a), 0.308, colors[i % 4]!);
      boss(0.439 * Math.cos((i * tau) / 8), 0.439 * Math.sin((i * tau) / 8) - 0.258, 0.077, colors[i % 4]);
    }
    j.lantern(0, -0.21);
    for (let i = 0; i < 4; i++) {
      const a = (i * tau) / 4;
      const x = 2.234 * Math.sin(a),
        z = 2.234 * Math.cos(a);
      for (const side of pair) {
        const u = x + side * 0.467 * Math.sin(a + 0.128 * Math.PI),
          v = z + side * 0.467 * Math.cos(a + 0.128 * Math.PI);
        drum(u, v - 0.41, 0.103, 0.389, wood);
        beam(u, v - 0.41, x, z - 0.401, 0.115, brass);
      }
      wheel(x, z - 0.401, 0.488, (step * 2.87) / tau);
    }
  }
  function spindles(p: number) {
    drum(0, -0.176, 0.996, 0.178);
    foot(0, -0.203, 0.923, 0.923, "#314a5b");
    for (const side of pair) {
      const x = side * 0.449;
      drum(x, -0.39, 0.413, 0.194);
      for (let k = 0; k < 4; k++) {
        const center = -0.12 - rise * (0.629 + k * 0.239);
        const top: Point[] = [];
        for (let i = 0; i < 4; i++) {
          const a = tau * (i / 4 + 0.125 + side * p);
          top.push([x + 0.392 * Math.cos(a), center + 0.392 * Math.sin(a)]);
        }
        j.poly(
          top.map(([u, v]) => [u, v + 0.134] as const),
          "#74402b",
        );
        j.poly(
          top.map(([u, v]) => [u, v + 0.099] as const),
          side < 0 ? colors[1]! : colors[0]!,
        );
        j.poly(top, brass);
      }
      boss(x, -1.381, 0.097);
      const t = fraction(3 * p - 1.27);
      if (t > 0) beam(x, -0.286, x * (1 - t), -0.286 + 0.59 * t, 0.047, side < 0 ? colors[1]! : colors[0]!);
    }
    drum(0, 0.36, 0.199, 0.411);
    boss(0, 0.35, 0.106, "#314a5b");
    const sum = fraction(5 * p - 3.46);
    if (sum > 0) foot(0, 0.327, 0.096 * sum, 0.096 * sum, "#fff2ae");
  }
  function staircase(p: number, s?: Study) {
    for (const i of [1, 0]) {
      const x = (i - 0.5) * 1.244,
        z = -(0.572 + 0.457 * i) * rise;
      plate(x, z, 1.213, 1.721, rock, -z);
      // Masonry facing follows the stepped bed, down to the timber plinth.
      const rows = i + 1;
      for (let row = 0; row < rows; row++) {
        const tiles = row % 2 ? 2 : 3,
          w = 1.19 / tiles,
          d = -z / rows;
        for (let k = 0; k < tiles; k++)
          plate(
            x + (k - (tiles - 1) / 2) * w,
            z + 0.835 + (row + 0.5) * d,
            w - 0.023,
            d - 0.043,
            rock,
            0.051,
          );
      }
      j.trough(x, z, 1.083, 1.591);
      for (const side of pair) drum(x + side * 0.489, z - 0.953, 0.088, 0.146);
      const busy = [0, 1, 2].some((k) => microbatchAt(s, p, k) === i);
      face(x, z - 0.917, busy ? 0.763 : 0.058, 0.083, colors[0]!);
    }
    const rail = (x: number) => -0.713 - rise * (1.696 + (0.413 * x) / 1.04);
    for (const side of pair) {
      const y = side * 0.171;
      beam(-1.04, rail(-1.04) + y, 1.04, rail(1.04) + y, 0.056, brass);
    }
    for (let i = 0; i < 10; i++) {
      const x = -1.04 + 2.08 * cycle(p * 4 + i / 10);
      plate(x, rail(x), 0.082, 0.327);
    }
    for (const x of [-1.04, 1.04]) {
      plate(x, (rail(x) - 0.927) / 2, 0.113, -rail(x) - 0.927);
      wheel(x, rail(x), 0.231, -4 * p);
    }
    plate(0, -rise * (0.851 + 0.218 * Math.sin(4 * tau * p)), 0.268, 1.428);
    for (let i = 0; i < 3; i++) {
      const lane = microbatchAt(s, p, i);
      if (lane !== 0 && lane !== 1) continue;
      const lift = lane === 0 && !s?.branch ? fraction((p * 4 - i - 0.671) / 0.329) : 0;
      const height = 0.573 + (lane + lift) * 0.457 + 0.211 * Math.sin(Math.PI * lift);
      jewel(
        (lane + lift - 0.5) * 1.211,
        (s?.branch ? 0 : (i - 1) * 0.425) - height * rise,
        0.365,
        colors[i]!,
      );
    }
  }
  function dispatch(split: boolean, p: number, s?: Study) {
    if (split) {
      drum(0, 0.612, 0.309, 0.231);
      foot(0, 0.598, 0.218, 0.218, colors[0]);
    } else plate(0, -0.216, 0.176, 1.917, brass);
    for (const side of pair) {
      const u = side * 0.705;
      if (split) {
        const high = side < 0 ? 1.33 : 0.961;
        const y = -0.399 - high * rise,
          tint = side < 0 ? colors[1]! : colors[2]!;
        drum(u, y, 0.341, high * rise - 0.126, wood);
        drum(u, y - 0.442, 0.164, 0.521);
        boss(u, y - 0.493, 0.116, tint);
        for (const sign of pair) beam(u + sign * 0.189, y + 0.401, sign * 0.133, 0.61, 0.076, brass);
        const flow = fraction((p - 0.48) * 3.558);
        if (flow > 0)
          beam(
            u,
            y + 0.401,
            u * (1 - flow),
            y + 0.401 + (0.61 - y - 0.401) * flow,
            side < 0 ? 0.095 : 0.05,
            tint,
          );
        wheel(u, y, 0.437, p * side);
        const k = fraction((p - 0.391) * 2.62);
        if (k <= 0.86)
          jewel(
            u * (1 - k),
            -0.206 + 1.044 * k - (0.406 + (high - 0.65) * (1 - k)) * rise,
            side < 0 ? 0.352 : 0.243,
            side < 0 ? colors[0]! : colors[1]!,
          );
      } else {
        plate(u, -0.03, 1.056, 1.996);
        j.trough(u, -0.03, 0.936, 1.867);
        for (const sign of pair) plate(u + sign * 0.398, -1.097, 0.113, 0.692);
        plate(u, -1.459, 1.117, 0.191);
        j.lantern(u, -1.459);
        paddleGate(u, side * p * (s?.branch ? 1.5 : 3));
        for (let i = 0; i < (s?.branch ? 1 : 2); i++)
          jewel(u, 0.39 - cycle(p + 0.5 * i) * 1.061, 0.314, colors[(side > 0 ? 1 : 0) + 2 * i]!);
      }
    }
    if (split && p > 0.743) boss(0, 0.51, 0.101 * fraction((p - 0.743) * 5.2), "#ffdda4");
  }
  function paddleGate(x: number, p: number) {
    const y = -0.654;
    for (const side of pair) drum(x + 0.392 * side, y, 0.106, 0.188);
    beam(x - 0.392, y, x + 0.392, y, 0.091, wood);
    for (let i = 0; i < 4; i++) {
      const v = y + 0.14 * Math.sin(p * tau + i * 0.527);
      plate(x + (i - 1.5) * 0.17, v, 0.112, cell * 6, brass, cell * 2);
    }
  }
  return { race, spindles, staircase, dispatch };
}
