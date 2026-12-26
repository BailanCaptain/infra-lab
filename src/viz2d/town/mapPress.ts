import { output, weights } from "../../sim/town/chain";
import { fraction } from "../../sim/town/demonstration";
import { cell, type Joinery, rise } from "./mapJoinery";

const pair = [-1, 1];
const colors = ["#74e4d4", "#f3ba6f", "#ef8e6a", "#85c7ff"];

// The shaft, stamp hinges and loom hang above the back edge of the
// table. Keep them clear of the three travelling tokens on its near side.
export function mapPress(j: Joinery) {
  const { beam, plate, boss, face, brass, wood, jewel, drum } = j;
  function courier(p: number) {
    const shaft = -0.93 - 1.63 * rise;
    const hinge = -0.31 - 1.138 * rise;
    for (const side of pair) {
      const x = 1.24 * side;
      plate(x, (shaft - 0.281) / 2, 0.176, -shaft - 0.281);
      plate(x, -0.101, 0.251, 1.146);
      boss(x, -0.598, 0.096);
    }
    plate(0, shaft, 2.93, 0.134, brass);
    plate(0, 0.416, 2.695, 0.612, "#80513c");
    for (let i = 0; i < 14; i++) plate((i - 6.5) * 0.166, 0.372, 0.136, 0.44, brass, 0.058);
    plate(0, hinge - 0.173, 2.68, 0.179);
    beam(-1.21, hinge, 1.21, hinge, 0.072, brass);
    for (let i = 0; i < 3; i++) {
      const x = (i - 1) * 0.702;
      const cam = shaft + 0.129 * Math.sin(2 * Math.PI * (p - i / 3));
      plate(x, (cam + hinge) / 2, 0.084, hinge - cam, brass);
      plate(x, cam, 0.204, 0.476);
      const t = fraction(p * 3 - i);
      const angle = 1.03 * Math.sin(Math.PI * t);
      const length = 0.603 * (rise * Math.cos(angle) + Math.sin(angle));
      plate(x, hinge + length / 2, 0.47, length, wood, 0.041);
      plate(x, hinge + length, 0.486, 0.096, brass);
      for (let k = 0; k <= i; k++) face(x, hinge + length * (0.31 + 0.181 * k), 0.259, 0.058, colors[i]!);
      const dx = fraction((t - 0.54) * 2.25);
      jewel(x + dx * 0.361, 0.397 - 0.057 * Math.sin(Math.PI * dx), 0.351, colors[i]!);
    }
    face(0, 0.936, 2.014, 0.129, "#593b2a");
    const w = Math.floor(3 * p + 0.391) * 0.658;
    face((w - 1.974) / 2, 0.936, w, 0.07, colors[0]!);
  }

  function loom(p: number) {
    const axle = -0.862 - 1.742 * rise;
    for (const side of pair) {
      const x = side * 1.289;
      plate(x, (axle + 0.366) / 2, 0.171, 0.366 - axle);
      boss(x, axle, 0.121);
      boss(x, 0.31, 0.104);
    }
    beam(-1.38, axle, 1.38, axle, 0.07, brass);
    for (const z of [-1.68, 0.268]) plate(0, z, 2.586, 0.167);
    for (let i = 0; i < 6; i++) {
      const x = (i - 2.5) * 0.362;
      face(x, (0.268 + axle) / 2, cell, 0.268 - axle, "#916638");
      plate(x, axle, 0.283, 0.33, colors[i % 4]!);
      face(x, axle + 0.119 * Math.sin(8 * Math.PI * p), 0.228, cell, "#fff0b2");
      for (const [c, w] of weights[i]!.entries()) {
        const v = 0.268 - c * 0.244 - rise * (0.514 + c * 0.227);
        boss(x, v, 0.061 + Math.abs(w) * 0.056, w > 0 ? "#fadd9a" : "#886249");
      }
    }
    plate(0, 0.87, 2.487, 0.352);
    for (const [i, value] of output[Math.min(2, Math.floor(3 * p))]!.entries()) {
      const t = fraction(p * 4 - i);
      const v = 0.324 - i * 0.244 - rise * (0.583 + i * 0.227);
      beam(-1.26, v, 1.26, v, cell, "#f5c77b");
      jewel(-1.025 + 2.05 * t, v, 0.219, colors[i]!);
      const height = rise * 0.218 * (0.436 + 1.074 * Math.abs(value) * t);
      const u = (i - 1.5) * 0.476;
      drum(u, 0.855 - height, 0.152, height);
      boss(u, 0.855 - height, 0.107, colors[i]);
      j.glow(u, 0.855 - height, 0.092, colors[i]!);
    }
  }
  return { loom, courier };
}
