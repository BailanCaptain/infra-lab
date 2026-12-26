import * as T from "three";
import type { ChassisParts } from "./sceneMaterials";

export function buildCutawayChassis(parts: ChassisParts, cutFront = false, lowBack = false) {
  const { mat: m, root } = parts;
  parts.rounded(m.shell, 0, 0.215, 0, 10.6, 0.43, 6.4, 0.16);
  parts.rounded(m.plate, 0, 0.48, -0.08, 10.03, 0.1, 5.75, 0.06);
  // Cut only the central backplane in the overflow elevation. The two service
  // shoulders remain full-height outside the projected bank of sixteen Dies.
  parts.rounded(m.shell, 0, lowBack ? 1.2 : 1.76, -3, 10.57, lowBack ? 1.8 : 3.23, 0.37, 0.16);
  parts.rounded(m.plate, 0, lowBack ? 1.23 : 1.8, -2.79, 10.04, lowBack ? 1.62 : 2.68, 0.1, 0.045);
  if (lowBack) {
    for (const sign of [-1, 1]) {
      parts.rounded(m.shell, sign * 4.7, 2.63, -3, 1.14, 1.48, 0.37, 0.12);
      parts.rounded(m.plate, sign * 4.56, 2.52, -2.79, 0.92, 1.24, 0.1, 0.045);
    }
  }
  // The sides taper towards an open service lip, leaving the HBM bodies visible.
  const side = new T.Shape();
  side.moveTo(-3.08, 0.28);
  side.lineTo(-3.08, 3.2);
  side.quadraticCurveTo(-3.08, 3.37, -2.9, 3.37);
  side.lineTo(1.77, 3.37);
  side.quadraticCurveTo(1.98, 3.37, 2.04, 3.08);
  side.lineTo(2.55, 1.1);
  side.quadraticCurveTo(2.64, 0.77, 3.08, 0.76);
  side.lineTo(3.08, 0.28);
  side.closePath();
  const geo = new T.ExtrudeGeometry(side, {
    depth: 0.17,
    bevelThickness: 0.055,
    bevelSize: 0.055,
    bevelSegments: 4,
  });
  geo.rotateY(-Math.PI / 2);
  const edges = new T.EdgesGeometry(geo, 25);
  for (const sign of [-1, 1]) {
    if (sign === -1 && cutFront) {
      // Keep the fan, fins and rear shoulder. The low forward sill opens onto Card 0.
      parts.rounded(m.shell, -5.1, 0.44, 0, 0.32, 0.64, 6.23, 0.12);
      parts.rounded(m.shell, -5.1, 1.86, -2.16, 0.3, 3.01, 1.84, 0.14);
      parts.rounded(m.plate, -4.94, 1.97, -2.12, 0.066, 2.38, 1.45, 0.03);
      for (let i = 0; i < 3; i++) parts.box(m.wire, -4.52 + i * 0.14, 0.57, -0.18, 0.05, 0.05, 4.2);
    } else {
      const wall = new T.Mesh(geo, m.shell);
      wall.position.x = sign * 5.1 + 0.085;
      root.add(wall);
      wall.updateMatrix();
      parts.outline(edges, wall.matrix);
    }
    const x = sign * 4.52;
    for (const [radius, z, material] of [
      [0.39, -2.64, m.wire],
      [0.345, -2.59, m.metal],
      [0.23, -2.55, m.plate],
    ] as const) {
      const ring = new T.Mesh(new T.TorusGeometry(radius, 0.037, 6, 34), material);
      ring.position.set(x, 2.06, z);
      root.add(ring);
    }
    for (let i = 0; i < 3; i++) {
      parts.box(m.wire, x, 0.635 + i * 0.035, 0.06, 0.055, 0.045, 3.65);
      parts.box(m.metal, x - 0.16 * sign, 0.63 + i * 0.068, 1.86, 0.36, 0.045, 0.055);
    }
    const near = sign < 0 && cutFront;
    for (let i = 0; i < 9; i++)
      parts.box(
        m.metal,
        x - 0.27 + i * 0.067,
        near ? 1.03 : 1.25,
        near ? -1.88 : -0.58,
        0.03,
        near ? 0.88 : 1.39,
        near ? 1.12 : 2.46,
        true,
      );
    parts.box(m.plate, x, 0.66, -0.58, 0.65, 0.26, 2.57, true);
    for (let i = 0; i < 14; i++) parts.box(m.wire, sign * 5.244, 0.65 + i * 0.055, -2.1, 0.018, 0.016, 1.42);
  }
  edges.dispose();
  parts.rounded(m.shell, 0, 0.43, 3.02, 10.5, 0.62, 0.36, 0.12);
  parts.box(m.metal, 0, 0.75, 2.88, 9.85, 0.055, 0.08);
  for (let i = 0; i < 4; i++) {
    const light = new T.Mesh(new T.TorusGeometry(0.058, 0.011, 6, 14), m.wire);
    light.position.set(-4.19 + i * 0.225, 0.48, 3.205);
    root.add(light);
  }
  // Distinct aluminum fins cast a fine rhythm over the darker rear plate.
  parts.box(m.wire, 0, lowBack ? 1.28 : 1.99, -2.64, 8.12, lowBack ? 1.38 : 2.03, 0.15);
  for (let i = 0; i < 68; i++)
    parts.box(
      m.metal,
      -3.96 + i * 0.118,
      lowBack ? 1.3 : 2.04,
      -2.41,
      0.032,
      lowBack ? 1.48 : 2.16,
      0.46,
      true,
    );
  for (let i = 0; i < 3; i++) parts.box(m.comm, 0, 0.56, 2.38 + i * 0.106, 8.26, 0.036, 0.035);
}
