import * as T from "three";
import { capacityVolumes } from "@/sim/modelspec/workbenchCapacity";
import type { DeploymentDie, DeploymentHost } from "@/sim/pareto/a3/workbenchSnapshots";
import type { ChassisParts } from "./sceneMaterials";

export const BLADE_BASE = 0.73;
export const BLADE_HEIGHT = 2.2;
export const BLADE_DEPTH = 3.91;
export interface DieTarget {
  die: DeploymentDie;
  proxy: T.Mesh;
  anchor: T.Vector3;
  top: T.Vector3;
  width: number;
}

function overflowCage(parts: ChassisParts, base: T.Vector3, size: T.Vector3) {
  const shape = new T.BoxGeometry(size.x, size.y, size.z);
  const ghost = new T.LineSegments(new T.EdgesGeometry(shape), parts.mat.ghost);
  ghost.computeLineDistances();
  ghost.renderOrder = 3;
  const tint = new T.Mesh(shape, parts.mat.tint);
  ghost.position.copy(base);
  tint.position.copy(ghost.position);
  parts.root.add(ghost, tint);
}

/** In the cutaway the broad face is -X. Each step has two independently pickable
 * volumes across Z. The front elevation instead exposes both Dies along X. */
export function buildNpuBlades(parts: ChassisParts, host: DeploymentHost, stepped = false) {
  const { mat: m } = parts;
  const targets: DieTarget[] = [];
  const dieCount = host.role.plan.card.diesPerPhysicalCard;
  for (let card = 0; card < 8; card++) {
    const x = (card - 3.5) * 1.01;
    const lift = stepped ? card * 0.042 : 0;
    const base = BLADE_BASE + lift;
    parts.box(m.wire, x, 0.57, 0, 0.94, 0.055, 4.36, true);
    parts.box(m.metal, x, 0.63 + lift / 2, 0, 0.876, 0.14 + lift, 4.2, true);
    parts.box(m.comm, x, 0.56, 2.24, 0.036, 0.031, 0.52);
    const devices = host.dies.filter((d) => d.cardIndex === card);
    if (!devices.length) continue;
    const thick = stepped ? 0.6 : 0.8;
    const top = base + BLADE_HEIGHT;
    const coverHeight = stepped ? 2.34 : 2.23;
    const coverTop = stepped ? top + 0.106 : top;
    const coverCenter = coverTop - coverHeight / 2;
    const cut = !stepped && devices.some((die) => die.capacity.physicalOverflow > 0) ? 0.012 : 0;
    parts.box(m.glass, x, coverCenter - cut / 2, 0, thick + 0.062, coverHeight - cut, 4.07, true);
    for (const edge of [-1, 1]) {
      if (stepped) {
        parts.box(m.metal, x, base + 2.25, edge * 2.007, thick + 0.062, 0.08, 0.041, true);
        for (const side of [-1, 1])
          parts.box(m.metal, x + side * (thick / 2 + 0.012), coverCenter, edge * 1.99, 0.026, 2.32, 0.043);
      } else {
        parts.box(m.metal, x + edge * (thick / 2 + 0.016), coverCenter, 0, 0.031, coverHeight, 4.08, true);
      }
      parts.box(m.shell, x + edge * (thick / 2 + 0.01), coverTop - 0.026, 0, 0.042, 0.052, 4.08);
    }
    parts.box(m.metal, x, coverTop - 0.033, -1.95, thick, 0.056, 0.134);
    parts.box(m.plate, x, coverTop - 0.04, 1.98, thick, 0.07, 0.1, true);
    if (dieCount === 2)
      parts.box(
        m.metal,
        x,
        coverCenter,
        0,
        stepped ? thick + 0.018 : 0.024,
        coverHeight - 0.01,
        stepped ? 0.017 : 4.06,
        true,
      );
    for (const die of devices) {
      const offset = (die.dieIndex - (dieCount - 1) / 2) / dieCount;
      const width = stepped ? thick : thick / dieCount - 0.034;
      const depth = stepped ? BLADE_DEPTH / dieCount - 0.013 : BLADE_DEPTH;
      const cx = stepped ? x : x + offset * thick;
      const z = stepped ? offset * BLADE_DEPTH : 0;
      for (const { kind, bottom, height } of capacityVolumes(die.capacity)) {
        if (height <= 0) continue;
        // The bevel replaces a sliver of the segment, never adds capacity.
        const bottomY = base + BLADE_HEIGHT * bottom;
        const h = height * BLADE_HEIGHT;
        const seam = Math.min(0.014, h * 0.12);
        parts.box(m[kind], cx, bottomY + (h - seam) / 2, z, width, h - seam, depth, !stepped);
        parts.box(m.highlight, cx, bottomY + h - seam / 2, z, width, seam, depth);
      }
      const overflow = (BLADE_HEIGHT * die.capacity.physicalOverflow) / die.capacity.hbm;
      if (overflow > 0) {
        // A thin frosted cut face at the physical limit keeps the dashed cage
        // legible over the receding lid. It never adds to the capacity stack.
        if (cut) parts.box(m.cut, cx, top - cut / 2, z, width, cut, depth);
        overflowCage(
          parts,
          new T.Vector3(cx, base + BLADE_HEIGHT + overflow / 2, z),
          new T.Vector3(width, overflow, depth - 0.12),
        );
      }
      const proxy = new T.Mesh(new T.BoxGeometry(width + 0.02, BLADE_HEIGHT, depth), m.glass);
      proxy.position.set(cx, base + BLADE_HEIGHT / 2, z);
      proxy.visible = false;
      parts.root.add(proxy);
      targets.push({
        die,
        proxy,
        width,
        anchor: stepped ? new T.Vector3(x, base + 0.23, 2.05) : new T.Vector3(cx, base + 0.23, 2.03),
        top: new T.Vector3(x, top + (stepped ? 0.4 : -0.54), stepped ? -0.4 : 1.98),
      });
    }
  }
  return targets;
}

export function selectionFrame(width: number, material: T.Material, stepped = false) {
  const frame = new T.Group();
  const geo = new T.BoxGeometry(
    width + (stepped ? 0.125 : 0.035),
    BLADE_HEIGHT + (stepped ? 0.14 : -0.04),
    BLADE_DEPTH + 0.2,
  );
  const edges = new T.EdgesGeometry(geo);
  const vertices = edges.getAttribute("position");
  const a = new T.Vector3(),
    b = new T.Vector3(),
    axis = new T.Vector3(0, 1, 0);
  for (let i = 0; i < vertices.count; i += 2) {
    a.fromBufferAttribute(vertices, i);
    b.fromBufferAttribute(vertices, i + 1);
    const radius = stepped ? 0.032 : 0.02;
    const bar = new T.Mesh(new T.CylinderGeometry(radius, radius, a.distanceTo(b), 8), material);
    bar.position.addVectors(a, b).multiplyScalar(0.5);
    bar.quaternion.setFromUnitVectors(axis, b.sub(a).normalize());
    frame.add(bar);
  }
  geo.dispose();
  edges.dispose();
  return frame;
}
