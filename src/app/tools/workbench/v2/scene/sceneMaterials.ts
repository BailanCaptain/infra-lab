import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export function sceneMaterials(canvas: HTMLCanvasElement, night = false) {
  const style = getComputedStyle(canvas);
  const color = (key: string) => new T.Color(style.getPropertyValue(`--wb-3d-${key}`).trim());
  const solid = (key: string, roughness: number, metalness: number) =>
    new T.MeshStandardMaterial({ color: color(key), roughness, metalness });
  const glass = new T.MeshPhysicalMaterial({
    color: color("glass"),
    transparent: true,
    opacity: night ? 0.15 : 0.11,
    roughness: 0.15,
    metalness: 0.02,
    clearcoat: 0.9,
    clearcoatRoughness: 0.12,
    depthWrite: false,
  });
  const weight = solid("weight", night ? 0.43 : 0.4, 0.025);
  const kv = solid("kv", night ? 0.35 : 0.32, 0.025);
  weight.emissive.copy(weight.color).multiplyScalar(0.025);
  kv.emissive.copy(kv.color).multiplyScalar(0.035);
  return {
    shell: new T.MeshPhysicalMaterial({
      color: color("shell"),
      roughness: night ? 0.39 : 0.36,
      metalness: night ? 0.06 : 0.015,
      clearcoat: 0.22,
      clearcoatRoughness: 0.28,
    }),
    metal: solid("metal", night ? 0.32 : 0.3, night ? 0.58 : 0.62),
    plate: solid("plate", 0.49, 0.18),
    wire: solid("wire", 0.37, 0.4),
    glass,
    weight,
    runtime: solid("runtime", 0.45, 0.08),
    kv,
    highlight: solid("glass", 0.24, 0.17),
    cut: new T.MeshBasicMaterial({ color: color("cut"), toneMapped: false }),
    comm: solid("comm", 0.34, 0.08),
    edge: new T.LineBasicMaterial({ color: color("edge"), transparent: true, opacity: night ? 0.52 : 0.6 }),
    selection: new T.MeshBasicMaterial({ color: color("selection"), toneMapped: false }),
    ghost: new T.LineDashedMaterial({
      color: color("ghost"),
      toneMapped: false,
      dashSize: 0.075,
      gapSize: 0.045,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
    }),
    tint: new T.MeshBasicMaterial({
      color: color("tint"),
      transparent: true,
      opacity: 0.075,
      depthWrite: false,
      toneMapped: false,
    }),
  };
}
export type Materials = ReturnType<typeof sceneMaterials>;

/** Batch repeated solid parts and their crease lines in chassis-local coordinates. */
export class ChassisParts {
  private readonly boxes = new Map<T.Material, T.Matrix4[]>();
  private readonly lines: number[] = [];
  private readonly unit = new T.BoxGeometry();
  private readonly edges = new T.EdgesGeometry(this.unit);
  constructor(
    readonly root: T.Group,
    readonly mat: Materials,
  ) {}
  box(material: T.Material, x: number, y: number, z: number, w: number, h: number, d: number, edge = false) {
    const transform = new T.Matrix4().makeScale(w, h, d).setPosition(x, y, z);
    const parts = this.boxes.get(material) ?? [];
    parts.push(transform);
    this.boxes.set(material, parts);
    if (edge) this.outline(this.edges, transform);
  }
  outline(edges: T.EdgesGeometry, transform: T.Matrix4) {
    const attribute = edges.getAttribute("position");
    const p = new T.Vector3();
    for (let i = 0; i < attribute.count; i++) {
      p.fromBufferAttribute(attribute, i).applyMatrix4(transform);
      this.lines.push(p.x, p.y, p.z);
    }
  }
  rounded(material: T.Material, x: number, y: number, z: number, w: number, h: number, d: number, r: number) {
    const mesh = new T.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), material);
    mesh.position.set(x, y, z);
    this.root.add(mesh);
    mesh.updateMatrix();
    const edges = new T.EdgesGeometry(mesh.geometry, 14);
    this.outline(edges, mesh.matrix);
    edges.dispose();
  }
  finish() {
    // Soft contact shading at each HBM seam. Share the same vertex ramp across
    // all three layers so that a thin runtime layer keeps its actual height.
    const memory = this.unit.clone();
    const pos = memory.getAttribute("position");
    const tones = [];
    for (let i = 0; i < pos.count; i++) {
      const shade = 0.86 + 0.24 * pos.getY(i);
      tones.push(shade, shade, shade);
    }
    memory.setAttribute("color", new T.Float32BufferAttribute(tones, 3));
    for (const [material, items] of this.boxes) {
      const layer = material === this.mat.weight || material === this.mat.kv || material === this.mat.runtime;
      if (layer) material.vertexColors = true;
      const mesh = new T.InstancedMesh(layer ? memory : this.unit, material, items.length);
      if (material === this.mat.glass) mesh.renderOrder = 2;
      items.forEach((matrix, i) => {
        mesh.setMatrixAt(i, matrix);
      });
      this.root.add(mesh);
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.Float32BufferAttribute(this.lines, 3));
    const lines = new T.LineSegments(geometry, this.mat.edge);
    lines.renderOrder = 1;
    this.root.add(lines);
    this.edges.dispose();
  }
}
