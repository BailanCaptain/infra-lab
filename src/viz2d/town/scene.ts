import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { referenceCount } from "../../sim/town/demonstration";
import { type Annex, plots } from "../../sim/town/park";
import { cos, east, sin, south, UNIT } from "../../sim/town/world";
import type { palette } from "./atlas";
import type { Frame } from "./canvas2d";
import { lanternGrid } from "./lanterns";
import { cutoutDepth, type Kind, makePaint, type Sun, stabilizePaint } from "./lighting";
import { sharedDraw } from "./sharedDraw";
export type Paint = Kind | T.Material;
type Piece = { matrix: T.Matrix4; color: T.Color; parent: T.Object3D | undefined };
type Batch = {
  coverage?: readonly number[];
  mesh: T.InstancedMesh;
  changes: { index: number; piece: Piece }[];
};
// Orthographic screen-plane bounds in metres, including the tallest moving
// part, its shadow and the marker above it. Shared corridors stay independent.
const bounds = {
  17: [-23.5, -9.5, -12.0, 2.5],
  18: [-0.5, -4.5, 10.2, 5.5],
  19: [1.0, -1.8, 10.5, 6.8],
  20: [-11.5, -8.5, 0.5, 2.2],
  21: [-24.0, 0.5, -12.0, 13.5],
  22: [11.5, 5.0, 22.5, 14.5],
  blossom: [-14.0, 0.0, -4.5, 9.8],
  cafe: [-8.2, 2.4, -3.4, 6.2],
  brook: [5.5, -4.0, 22.5, 13.5],
  canal: [-18.0, -1.5, 4.0, 4.5],
  docks: [-45, 18, 46, 39],
  west: [-25, -13, -10.5, 16],
  middle: [-14, -13, 14, 16],
  east: [10.5, -13, 25, 16],
} as const;
const ranges = new Map(
  plots.map(({ n, x, y, z }) => {
    const line = z * sin - y * cos;
    // Include tall lighthouses (#40) and Act 6's suspended MTE aerial transfer line (#27->#28->#29).
    const spanX = n === 28 ? 11.5 : n === 40 ? 9.5 : 7.5;
    const topPad = n === 28 || n === 40 ? 9.5 : 7.0;
    return [n, [x - spanX, line - topPad, x + spanX, line + 6.5] as const];
  }),
);
type Zone = Annex | keyof typeof bounds;
// Dense gardens need small bounds in a close-up, but a fixed 5 m grid
// also made thousands of nearly empty draws in both overview passes.
// Bisect along the longer axis once at load time. Spread-out stones can
// share a draw, and a whole flower bed still fits in a single batch.
function spatialGroups(pieces: Piece[]) {
  if (pieces.length < 48 || pieces.some((p) => p.parent)) return [pieces];
  const groups: Piece[][] = [];
  function split(items: Piece[]) {
    let left = Infinity,
      back = Infinity,
      right = -Infinity,
      front = -Infinity;
    for (const { matrix } of items) {
      const { 12: x, 14: z } = matrix.elements;
      left = Math.min(left, x);
      right = Math.max(right, x);
      back = Math.min(back, z);
      front = Math.max(front, z);
    }
    const w = right - left,
      h = front - back;
    const span = Math.max(w, h);
    if (items.length <= 16 || span <= 9 || (span <= 28 && items.length <= 96)) {
      groups.push(items);
      return;
    }
    const axis = w > h ? 12 : 14;
    items.sort((a, b) => a.matrix.elements[axis] - b.matrix.elements[axis]);
    const mid = items.length >>> 1;
    split(items.slice(0, mid));
    split(items.slice(mid));
  }
  split(pieces);
  return groups;
}
export const sunOffset = new T.Vector3(-20, 32, -14);
export const shadowFloor = -4.46;
// Union of the projected static batch and all its shadow receivers down to
// the stream bed. This also clips the corners of the light's rotated frustum.
function shadowBounds(mesh: T.InstancedMesh) {
  mesh.computeBoundingBox();
  const { min, max } = mesh.boundingBox!;
  const drop = Math.max(0, max.y - shadowFloor);
  return [
    min.x - 0.18,
    min.z * sin - max.y * cos - 0.18,
    max.x - (drop * sunOffset.x) / sunOffset.y + 0.18,
    (max.z - (drop * sunOffset.z) / sunOffset.y) * sin - shadowFloor * cos + 0.18,
  ] as const;
}
function district(id?: Zone) {
  return {
    id,
    rig: new T.Group(),
    motion: [] as ((frame: Frame) => void)[],
    groups: new Map<T.Material, Map<T.BufferGeometry, Piece[]>>(),
    batches: [] as Batch[],
  };
}
export const pi = Math.PI;
export const pair = [-1, 1];
export class Kit {
  // Moving mechanisms stay below four metres. Static crowns extend the
  // envelope once at assembly, so crossing a zone never resizes the shadow map.
  shadowTop = 4;
  readonly solid = new T.Scene();
  readonly air = new T.Scene();
  private current = district();
  private zones = new Map<Zone | undefined, ReturnType<typeof district>>([[undefined, this.current]]);
  private draws: ReturnType<typeof sharedDraw>[] = [];
  get motion() {
    return this.current.motion;
  }
  zone(id: Zone, build: () => void) {
    const parent = this.current;
    this.current = this.zones.get(id) ?? district(id);
    this.zones.set(id, this.current);
    try {
      build();
    } finally {
      this.current = parent;
    }
  }
  // The default non-indexed box repeats identical corners on every joint.
  readonly blocks = mergeVertices(new RoundedBoxGeometry(1, 1, 1, 1, 0.047), 1e-7);
  readonly square = new T.BoxGeometry();
  readonly ball = new T.SphereGeometry(0.5, 14, 10);
  readonly peg = new T.CylinderGeometry(0.5, 0.5, 1, 14);
  readonly plane = new T.PlaneGeometry();
  readonly ring = new T.TorusGeometry(0.45, 0.05, 7, 36);
  readonly glow = new T.MeshBasicMaterial();
  readonly glass = new T.MeshLambertMaterial({
    color: 0xc7f1eb,
    side: T.DoubleSide,
    transparent: true,
    opacity: 0.29,
    depthWrite: false,
  });
  readonly effects = new Set<T.Material>([this.glass]);
  readonly cutPaper = new Set<T.Material>();
  readonly cutouts = new Set<T.Material>();
  readonly textures: T.Texture[] = [];
  readonly lamps: T.PointLight[] = [];
  private illumination: ReturnType<typeof lanternGrid> | undefined;
  private disposers: (() => void)[] = [];
  private paints = new Map<string, T.MeshLambertMaterial>();
  private tmp = new T.Object3D();
  private out = new T.Matrix4();
  onDispose(fn: () => void) {
    this.disposers.push(fn);
  }
  getLampTexture(): T.DataTexture | undefined {
    return this.illumination?.map;
  }
  constructor(
    private art: ReturnType<typeof palette>,
    readonly env: Sun,
  ) {
    this.glass.onBeforeCompile = (s) => {
      s.uniforms.dusk = this.env.dusk;
      s.vertexShader =
        "varying vec3 glassPos;\n" +
        s.vertexShader.replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\n glassPos=(instanceMatrix*vec4(transformed,1.)).xyz;",
        );
      s.fragmentShader =
        "varying vec3 glassPos;uniform float dusk;\n" +
        s.fragmentShader.replace(
          "#include <opaque_fragment>",
          `
 float edge=pow(1.-abs(normal.z),3.);
 outgoingLight+=vec3(.36,.53,.6)*edge;
 float stripe=fract(.714*(glassPos.x+glassPos.z-glassPos.y*.836));
 float gleam=1.-smoothstep(.015,.074,abs(stripe-.383));
 outgoingLight+=vec3(.22,.344,.37)*(.46+normal.z*.27+gleam*.713)*(1.-dusk*.85);
 diffuseColor.a+=.14+.38*edge;
 #include <opaque_fragment>`,
        );
    };
  }
  material(k: Paint) {
    if (typeof k !== "string") return k;
    let paint = this.paints.get(k);
    if (!paint) {
      paint = makePaint(k, this.art, this.env);
      this.paints.set(k, paint);
    }
    return paint;
  }
  add(
    geometry: T.BufferGeometry,
    k: Paint,
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rx = 0,
    ry = 0,
    rz = 0,
    parent?: T.Object3D,
  ) {
    const mat = this.material(k);
    let byShape = this.current.groups.get(mat);
    if (!byShape) {
      byShape = new Map();
      this.current.groups.set(mat, byShape);
    }
    let list = byShape.get(geometry);
    if (!list) {
      list = [];
      byShape.set(geometry, list);
    }
    this.tmp.position.set(x, y, z);
    this.tmp.rotation.set(rx, ry, rz, "YXZ");
    this.tmp.scale.set(w, h, d);
    this.tmp.updateMatrix();
    list.push({ matrix: this.tmp.matrix.clone(), color: new T.Color(color), parent });
  }
  box(...a: Tail) {
    this.add(this.blocks, ...a);
  }
  orb(...a: Tail) {
    this.add(this.ball, ...a);
  }
  cyl(...a: Tail) {
    this.add(this.peg, ...a);
  }
  rod(
    k: Paint,
    color: number,
    x: number,
    y: number,
    z: number,
    a: number,
    b: number,
    c: number,
    d: number,
    parent?: T.Object3D,
  ) {
    const v = new T.Vector3(a - x, b - y, c - z);
    const len = v.length();
    const rot = new T.Euler().setFromQuaternion(
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize()),
      "YXZ",
    );
    this.cyl(k, color, (x + a) / 2, (y + b) / 2, (z + c) / 2, d, len, d, rot.x, rot.y, rot.z, parent);
  }
  pivot(x: number, y: number, z: number, parent: T.Object3D = this.current.rig) {
    const j = new T.Bone();
    parent.add(j);
    j.position.set(x, y, z);
    return j;
  }
  // Group both static and articulated parts by material/geometry. Only joint-bound
  // instance matrices change after construction, even on the articulated wheel.
  finish() {
    const receivers = new Set<T.MeshLambertMaterial>();
    const depths = new Map<T.MeshLambertMaterial, T.MeshDepthMaterial>();
    const shared = new Map<string, T.InstancedMesh[]>();
    const hardware = new Set<T.BufferGeometry>([this.blocks, this.square, this.ring, this.peg, this.ball]);
    for (const zone of this.zones.values()) {
      for (const [mat, shapes] of zone.groups)
        for (const [shape, all] of shapes)
          for (const pieces of spatialGroups(all)) {
            const mesh = new T.InstancedMesh(shape, mat, pieces.length);
            // The batch itself stays at identity. Joints are already folded
            // into the individual world matrices in update().
            mesh.matrixAutoUpdate = false;
            mesh.matrixWorldAutoUpdate = false;
            if (mat instanceof T.MeshLambertMaterial) receivers.add(mat);
            // Let foreground depth reject hidden terrain before its expensive
            // texture blends. At equal depth the deck still covers the lawn.
            if (mat === this.paints.get("meadow")) {
              mesh.renderOrder = 1;
              mat.depthFunc = T.LessDepth;
            } else if (mat === this.paints.get("pebble")) mesh.renderOrder = 2;
            const overlay = this.effects.has(mat);
            mesh.castShadow = !overlay && !mat.transparent && mat !== this.glow;
            mesh.receiveShadow = true;
            if (mat instanceof T.MeshLambertMaterial && mat.alphaTest && mat.map) {
              let depth = depths.get(mat);
              if (!depth) {
                depth = cutoutDepth(mat, this.env, this.cutouts.has(mat), this.cutPaper.has(mat));
                depths.set(mat, depth);
              }
              mesh.customDepthMaterial = depth;
            }
            mesh.frustumCulled = true;
            mesh.userData.zone = zone.id;
            const batch: Batch = { mesh, changes: [] };
            pieces.forEach((p, i) => {
              mesh.setColorAt(i, p.color);
              if (p.parent) batch.changes.push({ index: i, piece: p });
              else mesh.setMatrixAt(i, p.matrix);
            });
            if (batch.changes.length) {
              mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
              mesh.frustumCulled = false;
            } else if (mesh.castShadow) {
              batch.coverage = shadowBounds(mesh);
              this.shadowTop = Math.max(this.shadowTop, mesh.boundingBox!.max.y);
            }
            if (mesh.frustumCulled) mesh.computeBoundingSphere();
            if (overlay) this.air.add(mesh);
            else if (hardware.has(shape) && !mat.transparent && !mat.alphaTest) {
              // A rotating axle must not dirty every static post in town.
              const key = `${shape.id}/${mat.uuid}/${mesh.instanceMatrix.usage}`;
              const list = shared.get(key);
              if (list) list.push(mesh);
              else shared.set(key, [mesh]);
            } else this.solid.add(mesh);
            zone.batches.push(batch);
          }
      zone.groups.clear();
    }
    for (const parts of shared.values()) {
      if (parts.length === 1) this.solid.add(parts[0]!);
      else {
        const draw = sharedDraw(parts);
        this.draws.push(draw);
        this.solid.add(draw.mesh);
      }
    }
    this.illumination = lanternGrid(this.lamps);
    this.textures.push(this.illumination.map);
    for (const material of receivers) stabilizePaint(material, this.env, this.illumination.map);
  }
  update(frame: Frame) {
    this.env.t.value = frame.state.time;
    this.env.dusk.value = Number(frame.night);
    this.env.cells.value.set(frame.state.crystals);
    this.env.lotusRefs.value =
      frame.study?.act === 5 && frame.study.phase === 1 ? referenceCount(frame.study) : 2;
    const { view: v } = frame,
      left = east(v),
      top = south(v),
      right = left + v.w / (v.z * UNIT),
      bottom = top + v.h / (v.z * UNIT);
    for (const { id, rig, motion, batches } of this.zones.values()) {
      let visible = true;
      if (id !== undefined) {
        const [x, y, r, b] =
          typeof id === "number" && (id < 17 || id > 22)
            ? ranges.get(id as Annex)!
            : bounds[id as keyof typeof bounds];
        visible = right >= x && bottom >= y && left <= r && top <= b;
      }
      if (visible) {
        for (const f of motion) f(frame);
        rig.updateMatrixWorld();
      }
      for (const { mesh, changes, coverage } of batches) {
        // A crown outside its animation zone can still shade the next court.
        mesh.visible = coverage
          ? right >= coverage[0]! && bottom >= coverage[1]! && left <= coverage[2]! && top <= coverage[3]!
          : visible;
        if (visible && changes.length) {
          for (const { piece, index } of changes)
            mesh.setMatrixAt(index, this.out.multiplyMatrices(piece.parent!.matrixWorld, piece.matrix));
          mesh.instanceMatrix.needsUpdate = true;
        }
      }
    }
    for (const draw of this.draws) draw.update();
    this.illumination?.update();
  }
  dispose() {
    const resources = new Set<T.BufferGeometry | T.Material | T.Texture>([
      this.glass,
      this.glow,
      this.ring,
      this.plane,
      this.ball,
      this.peg,
      this.blocks,
      this.square,
      ...this.textures,
    ]);
    for (const zone of this.zones.values()) {
      for (const { mesh } of zone.batches) {
        mesh.dispose();
        resources.add(mesh.geometry);
        resources.add(mesh.material as T.Material);
        const map = (mesh.material as { map?: T.Texture | null }).map;
        if (map) resources.add(map);
        if (mesh.customDepthMaterial) resources.add(mesh.customDepthMaterial);
      }
      zone.rig.clear();
      zone.batches.length = zone.motion.length = 0;
    }
    this.zones.clear();
    for (const draw of this.draws) draw.mesh.dispose();
    this.draws.length = 0;
    for (const fn of this.disposers) fn();
    this.disposers.length = 0;
    for (const m of resources) m.dispose();
    this.art.dispose();

    this.air.clear();
    this.cutouts.clear();
    this.cutPaper.clear();
    this.lamps.length = 0;
    this.illumination = undefined;
    this.solid.clear();
  }
}
type Tail = Parameters<Kit["add"]> extends [unknown, ...infer Rest] ? Rest : never;
