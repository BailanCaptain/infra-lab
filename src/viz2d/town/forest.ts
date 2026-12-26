import * as T from "three";
import { ARCADE_SLUICES, GUILD_PAVILIONS } from "../../sim/town/pavilions";
import { STORYBOOK_LANDMARKS } from "../../sim/town/storybookWorld";
import { onTrail } from "../../sim/town/trails";
import { grove, meadowHeight, seeded } from "../../sim/town/world";
import { type Kit, pi } from "./scene";

const BUILDING_CLEARANCES = [
  ...STORYBOOK_LANDMARKS.filter((lm) => lm.kind !== "alpine_pine" && lm.kind !== "bamboo_lantern").map(
    (lm) => ({
      x: lm.x,
      z: lm.z,
      w: lm.footprintW,
      d: lm.footprintD,
    }),
  ),
  ...GUILD_PAVILIONS.map((p) => ({ x: p.x, z: p.z, w: 3.6, d: 2.9 })),
  ...ARCADE_SLUICES.map((s) => ({ x: s.x, z: s.z, w: 1.6, d: 1.2 })),
];

export function blocksBuildingFront(x: number, z: number): boolean {
  for (const b of BUILDING_CLEARANCES) {
    const dx = Math.abs(x - b.x);
    const dz = z - b.z;
    if (dx < b.w * 0.5 + 2.1 && dz > -b.d * 0.5 - 1.3 && dz < b.d * 0.5 + 5.6) {
      return true;
    }
  }
  return false;
}

function insideBuildingFootprint(x: number, z: number): boolean {
  for (const b of BUILDING_CLEARANCES) {
    if (Math.abs(x - b.x) < b.w * 0.5 + 0.6 && Math.abs(z - b.z) < b.d * 0.5 + 0.6) {
      return true;
    }
  }
  return false;
}

// Curved leaf clusters. The vertex normals describe a continuous crown rather than
// the face of the supporting mesh. The same UV weights drive both shadow and colour.
export function tuft() {
  const g = new T.PlaneGeometry(1, 1, 6, 5);
  const pos = g.getAttribute("position"),
    nor = g.getAttribute("normal");
  const v = new T.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = 0.26 - 0.59 * (x * x + y * y);
    pos.setZ(i, z);
    v.set(x, y, 0.381).normalize();
    nor.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}
export function forest(k: Kit) {
  const clump = tuft();
  for (const { x, z, h, white, off, shoots } of grove.trunks) {
    if (!white && blocksBuildingFront(x, z)) continue;
    k.zone(x < -13 ? "west" : x > 13 ? "east" : "middle", () => {
      const base = meadowHeight(x, z);
      const girth = Math.min(1, h / 3.15);
      if (white) {
        // One gently tapered stem flaring into the meadow beneath the blossom.
        const length = h * 0.667,
          trunk = new T.CylinderGeometry(0.127, 0.214, length, 12, 10);
        const vertices = trunk.getAttribute("position");
        for (let i = 0; i < vertices.count; i++) {
          const y = vertices.getY(i),
            t = y / length + 0.5,
            flare = 1 + 0.476 * Math.exp(-12 * t);
          vertices.setXYZ(
            i,
            vertices.getX(i) * flare + 0.074 * Math.sin(t * 6.12),
            y,
            vertices.getZ(i) * flare,
          );
        }
        // This tapered trunk has metre geometry and a unit instance scale.
        const uv = trunk.getAttribute("uv");
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.341, uv.getY(i) * length);
        trunk.computeVertexNormals();
        k.add(trunk, "bark", 0xeecab6, x, base + length * 0.5 - 0.045, z, 1, 1, 1);
      } else {
        k.rod("bark", 0xdcbf9e, x, base - 0.033, z, x + off, base + h * 0.674, z, 0.477 * girth);
      }
      for (let j = 0; j < 6; j++) {
        const a = (j * pi) / 3 + off;
        if (!white)
          k.rod(
            "bark",
            0xbaa284,
            x,
            base + 0.31 * girth,
            z,
            x + 0.398 * girth * Math.sin(a),
            base - 0.056,
            z + 0.398 * girth * Math.cos(a),
            0.171 * girth,
          );
        k.rod(
          "bark",
          0xd0b298,
          x + (white ? 0.028 : off * 0.5),
          base + h * (white ? 0.394 : 0.449),
          z,
          x + Math.sin(a) * h * (white ? 0.287 : 0.289),
          base + h * (white ? 0.754 : 0.836),
          z + (white ? 0.127 : 0.207) * h * Math.cos(a),
          white ? 0.152 : 0.223 * girth,
        );
      }

      for (const [i, s] of shoots.entries())
        k.add(
          clump,
          white ? "cherry" : s.lime ? "lime" : "oak",
          white ? 0xffedf0 : i < 2 ? 0x9bb36e : 0xc8d284,
          s.x,
          base + s.h,
          s.z,
          s.w,
          s.w * 0.91,
          s.w,
          s.tilt,
          s.angle,
          s.twist,
        );
    });
  }
  // This cutout contains three separate petals. Give the full spray enough
  // logical cells that the spaces between them survive the leaf sampler.
  k.zone("blossom", () => {
    for (const [a, b, c] of grove.drifts) {
      const j = k.pivot(0, 0, 0);
      k.add(k.plane, "petal", 0xfff2ee, 0, 0, 0, 0.237, 0.229, 1, 0, 0, 0, j);
      k.motion.push(({ state }) => {
        const d = (a + state.time * 0.139) % 1;
        j.position.set(
          -12.04 + b * 3.56 + 1.52 * d + 0.331 * Math.sin(9 * d + c * 8),
          4.11 - 3.646 * d,
          6.44 + c * 2.15 + Math.cos(d * 7 + b * 3) * 0.263,
        );
        j.rotation.set(d * 9, d * 11 + c * 5, d * 3);
      });
    }
  });

  // Small understory groups between the cliff and meadow soften the rock line.
  const groundcover = seeded(906);
  for (const [x, z] of [
    [-7.91, -1.96],
    [-9.21, -2.13],
    [-2.18, -3.87],
    [-1.29, -2.88],
    [-10.7, 6.96],
    [-9.78, 7.61],
    [-10.872, 7.49],
    [-10.86, 7.19],
    [9.677, -1.76],
    [7.66, -4.73],
    [11.76, 5.6],
    [-8.82, -3.15],
    [-0.438, 5.96],
    [1.217, 6.48],
    [6.848, 6.492],
    [-8.493, 0.082],
    [-2.22, 3.341],
  ] as const) {
    for (let i = 0; i < 8; i++) {
      const w = 0.304 + 0.49 * groundcover(),
        h = w * 0.79;
      const a = x + groundcover() * 0.91 - 0.44,
        b = z + groundcover() * 0.47,
        yaw = groundcover() - 0.5;
      if (!grove.clearSteps(a, b, w * 0.5, h * 0.43) || onTrail(a, b, w * 0.23)) continue;
      k.add(
        k.plane,
        i % 3 ? "fern" : "flower",
        i % 3 ? 0xa4bc72 : 0xf5ebd2,
        a,
        meadowHeight(a, b) + h * 0.33,
        b,
        w,
        h,
        1,
        -0.69,
        yaw,
      );
    }
  }

  for (const { x, z, w, yaw } of grove.shrubs)
    if (!insideBuildingFootprint(x, z))
      k.add(
        clump,
        "bush",
        0xb2c47c,
        x,
        meadowHeight(x, z) + 0.013 + w * 0.23,
        z,
        w,
        0.911 * w,
        w,
        -0.64,
        yaw,
      );
  for (const { x, z, size, yaw } of grove.petals)
    k.add(k.plane, "petal", 0xfff4f2, x, meadowHeight(x, z) + 0.035, z, size, size, 1, -pi / 2, yaw);
  for (const { i, x, z, h, thicket, tilt, yaw } of grove.herbs)
    if (!onTrail(x, z, h * 0.32))
      k.add(
        k.plane,
        i % 9 === 1 ? "flower" : i % 4 === 0 ? "fern" : "grass",
        thicket ? 0x8ea668 : 0xe8dcb8,
        x,
        meadowHeight(x, z) - 0.03 + h * 0.382,
        z,
        h * 1.32,
        h,
        0.58,
        tilt,
        yaw,
      );

  for (const [x, z] of [
    [-9.2, 1.92],
    [-9.83, 2.08],
    [10.531, 3.79],
    [-12, 0.85],
  ] as const)
    k.add(k.plane, "lily", 0xffffff, x, 0.038, z, 0.63, 0.602, 1, -pi * 0.475, 0.55);
}
