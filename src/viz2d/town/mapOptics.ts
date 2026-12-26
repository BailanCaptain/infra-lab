import type { Study } from "../../sim/town/demonstration";
import { cell, type Joinery, rise } from "./mapJoinery";
import {
  focalPoint,
  keys,
  keyWeight,
  mirror,
  mirrorAngle,
  prism,
  prismRow,
  protractor,
  spectralRod,
  spectrum,
} from "./opticalBench";
import { attachment } from "./relief";

const glass = ["#77f8ed", "#ffbe65", "#ff9487", "#8aceff"];
const row = (p: { y: number; z: number }) => p.z - p.y * rise;
const halves = [-1, 1];
const colors = spectrum.map(({ tint }) => `#${tint.toString(16)}`);
const feet = [attachment("mirror", 9, 28, mirror.scale), attachment("mirror", 88, 0, mirror.scale)];

export function mapOptics(
  j: Joinery,
  card: (name: "mirror" | "prism", x: number, z: number, scale: number) => void,
) {
  const { beam, brass, wood, rock, plate, drum, boss, foot, face } = j;
  function ray(x: number, z: number, u: number, v: number, width: number, color: string) {
    beam(x, z, u, v, width * 2.16, `${color}41`);
    beam(x, z, u, v, width, color);
    beam(x, z, u, v, 0.011, "#fff8d9");
  }
  function refraction(p: number, s?: Study) {
    drum(0, -0.1, 0.967, 0.119, wood);
    foot(0, -0.142, 0.89, 0.89, j.gravel);
    foot(0, -0.142, 0.89, 0.89, "#159ba7a1");
    foot(0, -0.172, 0.675, 0.675, brass);
    for (const [i, { x, z }] of spectrum.entries()) {
      const { scale } = spectralRod(i, p, s);
      const base = z - rise * 0.296;
      const y = base - scale * 0.576 * rise;
      drum(x, base, 0.128, 0.217);
      beam(x, base, x, y, 0.089, "#845238");
      beam(x - 0.017, base, x - 0.017, y, cell, "#f9d790");
      boss(x, y, 0.099, colors[i]);
      j.glow(x, y, 0.083, colors[i]!);
    }
    foot(0.046, row(prism) - 0.336, 0.584, 0.339);
    card("prism", 0, row(prism), prism.scale);
    for (const side of halves) j.lantern(side * 1.088, 0.46);
    for (const [i, { x, z, edge }] of spectrum.entries()) {
      const { scale, reach, width } = spectralRod(i, p, s);
      if (!reach) continue;
      const v = row(edge);
      const y = z - rise * (0.296 + 0.576 * scale);
      ray(edge.x, v, edge.x + (x - edge.x) * reach, v + (y - v) * reach, width * 0.032, colors[i]!);
    }
    for (let i = 0; i < 3; i++) {
      const x = (i - 1) * 0.507;
      const height = (prismRow(p, s) === i ? 1.77 : 0.48) * 0.198 * rise;
      plate(x, 0.997 - height, 0.343, 0.213, wood, height);
      face(x, 0.986 - height, 0.253, 0.078, glass[i]!);
    }
  }
  function reflection(p: number, s?: Study) {
    const { radius, height, base, z } = protractor;
    const rim = z - base * rise;
    for (const side of halves) {
      const x = side * radius;
      drum(x, z, 0.253, 0.132, rock);
      drum(x, z - 0.115, 0.213, 0.117);
      beam(side * 0.742, -0.601, x, rim, 0.086, brass);
      j.lantern(side * 1.559, z - 0.106);
    }
    for (let i = 0; i < 24; i++) {
      const a = (Math.PI * i) / 24,
        b = (Math.PI * (i + 1)) / 24;
      const x = radius * Math.cos(a),
        y = rim - height * rise * Math.sin(a),
        u = radius * Math.cos(b),
        v = rim - height * rise * Math.sin(b);
      beam(x, y, u, v, 0.126, "#7d4e32");
      beam(x, y - cell, u, v - cell, 0.082, brass);
      if (!(i % 2)) beam(x, y, x * (i % 6 ? 0.937 : 0.882), y + 0.12 * rise * Math.sin(a), 0.049, "#ffe099");
    }
    const a = mirrorAngle(p, s);
    const u = radius * Math.cos(a),
      v = rim - height * rise * Math.sin(a);
    boss(u, v, 0.132);
    foot(u, v, 0.079, 0.079, "#fff7d8");
    j.glow(u, v, 0.086, "#ffdc95");
    drum(0, -0.09, 0.946, 0.294, rock);
    drum(0, -0.164, 0.989, 0.083);
    foot(0, -0.192, 0.925, 0.925, "#74cbbf");
    foot(0, -0.213, 0.866, 0.866, wood);
    for (const shoe of feet) {
      const h = row(mirror) + row(shoe);
      plate(shoe.x, h - 0.06, 0.239, 0.306, brass, 0.043);
      boss(shoe.x, h + 0.058, 0.04);
    }
    card("mirror", 0, row(mirror), mirror.scale);
    for (const [i, { x, z }] of keys.entries()) {
      const q = keyWeight(i, p, s);
      const y = z - 0.613 * rise,
        a = x * 0.729,
        b = z * 0.729;
      drum(x, z - 0.25, 0.282, 0.372, rock);
      drum(x, y, 0.226, 0.242);
      boss(x, y, 0.152, glass[i]);
      drum(a, b, 0.254, 0.132);
      if (q) {
        ray(x, y, focalPoint.x, row(focalPoint), 0.021 * (0.826 + 3.7 * q), glass[i]!);
        j.glow(x, y, 0.14, glass[i]!);
      } else {
        for (let k = 0; k < 3; k++) plate(a, b - (k + 0.55) * 0.211, 0.493, 0.189, wood, 0.03);
        for (const side of halves) face(a + side * 0.218, b - 0.337, 0.067, 0.661, brass);
        plate(a, b - 0.674, 0.532, 0.098, brass, 0.042);
      }
    }
    foot(focalPoint.x, row(focalPoint), 0.089, 0.089, "#fffde8");
    j.glow(focalPoint.x, row(focalPoint), 0.151, "#ffce85");
  }
  return { refraction, reflection };
}
